import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { memberStandings } from '../gym/passes/member-standing';
import { ADD_ON_FEATURE_KEYS, ADD_ONS, FEATURE_LIST, TABLET_PHOTOS, type AddOnKey } from './feature-list';
import {
  addOnOverrides,
  BASE_FEATURE_KEYS,
  cleanFeatureOverrides,
  FEATURE_NEEDS,
  MONEY_FEATURES,
  resolvePlaceConfig,
  type BaseFeatureKey,
  type FeatureKey,
  type FeatureOverrides,
  type PlaceConfig,
} from './place-types';
import { PLACE_TEMPLATES, type Misfit } from './place-templates';

type SwitchKey = BaseFeatureKey | AddOnKey;

const PLACE = {
  id: true,
  placeType: true,
  featureOverrides: true,
  crossBranchAccessEnabled: true,
  tabletPhotosEnabled: true,
} satisfies Prisma.TenantSelect;
type Place = Prisma.TenantGetPayload<{ select: typeof PLACE }>;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isBase = (key: string): key is BaseFeatureKey => (BASE_FEATURE_KEYS as readonly string[]).includes(key);
const addOnOf = (key: string) => ADD_ONS.find((a) => a.key === key);

/** Which features and add-ons a place has, and switching them. Only super admins get here. */
@Injectable()
export class PlaceFeaturesService {
  private readonly logger = new Logger(PlaceFeaturesService.name);

  constructor(private prisma: PrismaService) {}

  /** Every place in short: its add-ons, and the features switched by hand. */
  async overview() {
    const places = await this.prisma.tenant.findMany({ select: PLACE });
    return {
      addOns: ADD_ONS.map(({ key, name }) => ({ key, name })),
      places: places.map((place) => {
        const config = resolvePlaceConfig(place.placeType, place.featureOverrides);
        return {
          tenantId: place.id,
          addOns: ADD_ONS.filter((a) => this.hasAddOn(place, config, a.key)).map((a) => a.key),
          changed: BASE_FEATURE_KEYS.filter((k) => k in config.overrides).map((key) => ({
            key,
            name: FEATURE_LIST[key].name,
            on: config.features[key],
          })),
        };
      }),
    };
  }

  async ofPlace(tenantId: string) {
    const place = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: PLACE });
    if (!place) throw new NotFoundException('Place not found');
    const config = resolvePlaceConfig(place.placeType, place.featureOverrides);
    const confirm = await this.confirmations(place, config);
    return {
      kind: config.label,
      /** Which of the four groups the kind is in. */
      group: PLACE_TEMPLATES[config.template].label,
      features: BASE_FEATURE_KEYS.map((key) => ({
        key,
        ...FEATURE_LIST[key],
        on: config.features[key],
        usual: config.typeFeatures[key],
        changed: key in config.overrides,
        blocked: this.blocked(config, key),
        misfit: this.misfit(config, key),
        /** What switching it now does to things the place already has; null: nothing to ask. */
        confirm: confirm[key] ?? null,
      })),
      addOns: ADD_ONS.map(({ key, name, about, monthlyPrice, priceFor, freeForNow }) => ({
        key,
        name,
        about,
        monthlyPrice,
        priceFor,
        freeForNow,
        on: this.hasAddOn(place, config, key),
        blocked: this.blocked(config, key),
        misfit: this.misfit(config, key),
        confirm: confirm[key] ?? null,
      })),
      ownerChoices: [{ key: 'tabletPhotos', ...TABLET_PHOTOS, on: place.tabletPhotosEnabled }],
    };
  }

  /** One switch at a time, so two people on the same page never undo each other's. */
  async set(tenantId: string, key: string, on: boolean, adminId: string) {
    const addOn = addOnOf(key);
    if (!addOn && !isBase(key)) throw new NotFoundException('No such feature or add-on');
    await this.change(tenantId, async (tx, place) => {
      const config = resolvePlaceConfig(place.placeType, place.featureOverrides);
      const blocked = this.blocked(config, key as SwitchKey);
      if (blocked) throw new BadRequestException(blocked);
      if (addOn?.storedIn === 'crossBranchAccessEnabled') {
        // The same as PATCH /admin/tenants/:id/cross-branch: tablets must fetch every member again.
        await tx.tenant.update({ where: { id: tenantId }, data: { crossBranchAccessEnabled: on } });
        await tx.gymMemberProfile.updateMany({ where: { tenantId }, data: { updatedAt: new Date() } });
        return;
      }
      const feature = key as FeatureKey;
      const overrides = cleanFeatureOverrides(place.featureOverrides);
      // What someone chose for an add-on is always kept, so a later change of the defaults can't switch it.
      if (!addOn && on === config.typeFeatures[feature]) delete overrides[feature];
      else overrides[feature] = on;
      await this.save(tx, tenantId, overrides);
    });
    this.logger.log(`${key} switched ${on ? 'on' : 'off'} for place ${tenantId} by ${adminId}`);
    return this.ofPlace(tenantId);
  }

  /** The features go back to what the kind of place has. Add-ons stay: the place asked for those. */
  async backToUsual(tenantId: string, adminId: string) {
    await this.change(tenantId, async (tx, place) => {
      await this.save(tx, tenantId, addOnOverrides(place.featureOverrides));
    });
    this.logger.log(`Features back to the usual ones for place ${tenantId} by ${adminId}`);
    return this.ofPlace(tenantId);
  }

  /** Runs with the place's row locked. */
  private change(tenantId: string, work: (tx: Prisma.TransactionClient, place: Place) => Promise<void>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const place = await tx.tenant.findUnique({ where: { id: tenantId }, select: PLACE });
      if (!place) throw new NotFoundException('Place not found');
      await work(tx, place);
    });
  }

  private save(tx: Prisma.TransactionClient, tenantId: string, overrides: FeatureOverrides) {
    return tx.tenant.update({
      where: { id: tenantId },
      data: { featureOverrides: Object.keys(overrides).length ? { ...overrides } : Prisma.DbNull },
    });
  }

  private hasAddOn(place: Place, config: PlaceConfig, key: AddOnKey) {
    return addOnOf(key)?.storedIn === 'crossBranchAccessEnabled'
      ? place.crossBranchAccessEnabled
      : config.features[key as FeatureKey];
  }

  /** Why a switch can't be used here, or null. */
  private blocked(config: PlaceConfig, key: SwitchKey): string | null {
    if (config.memberBilling === 'NONE' && (MONEY_FEATURES as string[]).includes(key)) {
      return 'Nobody pays at this kind of place.';
    }
    const need = FEATURE_NEEDS[key as FeatureKey] ?? addOnOf(key)?.needs;
    if (need && !config.features[need]) return `Needs the ${FEATURE_LIST[need as BaseFeatureKey].name}.`;
    return null;
  }

  /** When a switch doesn't match this kind of place, and why. Only information: nothing is switched or refused. */
  private misfit(config: PlaceConfig, key: SwitchKey): Misfit | null {
    if (this.blocked(config, key)) return null;
    return PLACE_TEMPLATES[config.template].misfits[key] ?? null;
  }

  /** What to say before a switch is flipped from where it is now. Only for things the place has. */
  private async confirmations(place: Place, { features }: PlaceConfig): Promise<Partial<Record<SwitchKey, string>>> {
    const tenantId = place.id;
    const db = this.prisma;
    const person = { tenantId, deletedAt: null, user: { deletedAt: null, role: 'CLIENT' as const } };
    const [plans, walkInCards, payments, people, standings, tap, activities, staff, roaming] = await Promise.all([
      db.gymMembershipPlan.count({ where: { tenantId, deletedAt: null } }),
      db.card.count({ where: { type: 'DAILY', active: true, gym: { tenantId } } }),
      db.customerTransaction.count({ where: { tenantId } }),
      db.gymMemberProfile.findMany({
        where: { ...person, isStaff: false, status: { notIn: ['SUSPENDED', 'CANCELLED'] } },
        select: { userId: true },
      }),
      memberStandings(db, tenantId),
      db.event.findFirst({ where: { gym: { tenantId }, memberId: { not: null } }, select: { id: true } }),
      db.activity.count({ where: { tenantId, kind: 'CUSTOM', archivedAt: null, forStaff: false } }),
      db.gymMemberProfile.count({ where: { ...person, isStaff: true } }),
      db.gymMemberProfile.count({ where: { ...person, accessLevel: { not: 'SINGLE_BRANCH' } } }),
    ]);
    const valid = new Set(standings.filter((s) => s.standing === 'ACTIVE').map((s) => s.memberId));
    const withoutPass = people.filter((p) => !valid.has(p.userId)).length;

    const ask: Partial<Record<SwitchKey, string | false>> = {
      plans: features.plans && plans > 0 && `The Plans page is hidden. Its ${count(plans, 'plan')} ${plans === 1 ? 'is' : 'are'} kept.`,
      walkIns:
        features.walkIns &&
        walkInCards > 0 &&
        `The Walk-ins page is hidden. Its ${count(walkInCards, 'walk-in card')} ${walkInCards === 1 ? 'is' : 'are'} kept.`,
      revenue: features.revenue && payments > 0 && 'What was earned and paid is hidden. Nothing is deleted.',
      expiry: features.expiry
        ? people.length > 0 &&
          'People can come in after their last day. Billing then counts everyone active, not only those with a valid pass.'
        : withoutPass > 0 &&
          `${count(withoutPass, 'person has', 'people have')} no valid pass and will be refused at the door.`,
      hours: features.hours && !!tap && this.hoursOff(features),
      activities:
        features.activities &&
        activities > 0 &&
        `The device no longer shows its ${count(activities, 'activity', 'activities')}. Nothing is deleted.`,
      staffHours:
        features.staffHours &&
        staff > 0 &&
        `No more staff can be added. The ${count(staff, 'person', 'people')} already there ${staff === 1 ? 'stays' : 'stay'}.`,
    };
    for (const addOn of ADD_ONS) {
      const on = addOn.storedIn === 'feature' ? features[addOn.key as FeatureKey] : place.crossBranchAccessEnabled;
      if (on && (addOn.key !== 'crossBranch' || roaming > 0)) ask[addOn.key] = addOn.whenOff;
    }
    return Object.fromEntries(Object.entries(ask).filter(([, text]) => text)) as Partial<Record<SwitchKey, string>>;
  }

  private hoursOff(features: PlaceConfig['features']) {
    const also = [
      ...(features.staffHours ? [FEATURE_LIST.staffHours.name] : []),
      ...ADD_ONS.filter((a) => ADD_ON_FEATURE_KEYS.some((k) => k === a.key && features[k] && a.needs === 'hours')).map(
        (a) => a.name,
      ),
    ];
    return `The Hours page is hidden.${also.length ? ` ${also.join(' and ')} ${also.length === 1 ? 'goes' : 'go'} off with it.` : ''} Taps are still saved.`;
  }
}
