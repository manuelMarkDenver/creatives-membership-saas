// Enums matching backend Prisma schema
export enum BusinessCategory {
  GYM = 'GYM',
  OTHER = 'OTHER'
}

// Global/Platform roles for platform-wide access control
export enum Role {
  SUPER_ADMIN = 'SUPER_ADMIN',
  OWNER = 'OWNER', 
  MANAGER = 'MANAGER',
  STAFF = 'STAFF',
  ACCOUNTANT = 'ACCOUNTANT',
  CLIENT = 'CLIENT'
}

// Business-specific role enums (matching backend schema)
export enum GymRole {
  GYM_TRAINER = 'GYM_TRAINER',
  GYM_NUTRITIONIST = 'GYM_NUTRITIONIST',
  GYM_FRONT_DESK = 'GYM_FRONT_DESK',
  GYM_MAINTENANCE = 'GYM_MAINTENANCE',
  GYM_MEMBER = 'GYM_MEMBER'
}



export enum AccessLevel {
  FULL_ACCESS = 'FULL_ACCESS',
  MANAGER_ACCESS = 'MANAGER_ACCESS', 
  STAFF_ACCESS = 'STAFF_ACCESS',
  READ_ONLY = 'READ_ONLY'
}

export enum CustomerSubscriptionStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
  PENDING_ACTIVATION = 'PENDING_ACTIVATION'
}

export enum MembershipType {
  DAY_PASS = 'DAY_PASS',
  WEEKLY = 'WEEKLY',
  MONTHLY = 'MONTHLY',
  QUARTERLY = 'QUARTERLY',
  SEMI_ANNUAL = 'SEMI_ANNUAL',
  ANNUAL = 'ANNUAL',
  UNLIMITED = 'UNLIMITED',
  STUDENT = 'STUDENT',
  SENIOR = 'SENIOR',
  CORPORATE = 'CORPORATE'
}

// Core Models
export interface Tenant {
  id: string
  name: string
  slug: string
  /** Paid add-on: members may be allowed into other branches (super admin switches it on). */
  crossBranchAccessEnabled?: boolean
  /** A demo / sample place (seeded). Super admins can reset its history. */
  isDemo?: boolean
  category: BusinessCategory
  /** Kind of place (backend place-types.ts). The resolved config is in placeConfig. */
  placeType?: string
  /** This place's own feature switches on top of its type. null = the type's. */
  featureOverrides?: Partial<import('@/lib/place-types').PlaceFeatures> | null
  /** The type with this place's switches applied (sent by the tenant API). */
  placeConfig?: import('@/lib/place-types').PlaceConfig
  /** ISO code, for phone numbers. */
  country?: string
  logoUrl?: string
  address?: string
  phoneNumber?: string
  email?: string
  primaryColor?: string
  secondaryColor?: string
  websiteUrl?: string
  description?: string
  freeBranchOverride?: number
  // Email notification preferences
  emailNotificationsEnabled?: boolean
  welcomeEmailEnabled?: boolean
  adminAlertEmailEnabled?: boolean
  tenantNotificationEmailEnabled?: boolean
  digestFrequency?: string
  adminEmailRecipients?: string[]
  createdAt: string
  updatedAt: string
  users?: User[]
  branches?: Branch[]
  _count?: {
    users: number
    branches: number
  }
}

export interface Branch {
  id: string
  tenantId: string
  tenant?: Tenant
  name: string
  address?: string
  phoneNumber?: string
  email?: string
  isActive: boolean
  isMainBranch?: boolean
  /** What a walk-in pays for a day, in whole pesos. */
  dailyWalkInAmount?: number
  branchData?: any // JSON field for business-specific data
  createdAt: string
  updatedAt: string
  userBranches?: UserBranch[]
  _count?: {
    userBranches: number
    activeMembers?: number
    deletedMembers?: number
    staff?: number
  }
}

// Location type alias for gym-specific branches
export type Location = Branch

export interface User {
  id: string
  tenantId?: string
  tenant?: Tenant
  firstName: string
  lastName: string
  email?: string
  phoneNumber?: string
  role: Role
  /** The owner lets this login into Staff pay (lib/pay-access.ts). */
  canManagePay?: boolean
  photoUrl?: string // Member photo URL
  notes?: string
  deletedAt?: string
  deletedBy?: string
  createdAt: string
  updatedAt: string
  userBranches?: UserBranch[]
  gymMemberProfile?: GymMemberProfile
  /** Has one of our own test cards (demo places only). It is given and turned off on the device, not here. */
  hasTestCard?: boolean
  gymSubscriptions?: Array<{
    id: string
    status: string
    startDate: string
    endDate: string
    cancelledAt?: string | null
    cancellationReason?: string | null
    branchId?: string
    createdAt?: string
    price?: number
    currency?: string
    gymMembershipPlan?: {
      id: string
      name: string
      price: number
      duration: number
      type: string
    }
  }> // Gym-specific subscriptions from gym-subscriptions API
}

export interface UserBranch {
  id: string
  userId: string
  branchId: string
  user?: User
  branch?: Branch
  accessLevel: AccessLevel
  isPrimary: boolean
  permissions?: any // JSON field for fine-grained permissions
  createdAt: string
  updatedAt: string
}

export interface MembershipPlan {
  id: string
  tenantId: string
  tenant?: Tenant
  name: string
  description?: string
  price: number
  duration: number // Duration in days
  type: MembershipType
  benefits?: any[] // JSON array of benefits
  createdAt: string
  updatedAt: string
}

export interface CustomerSubscription {
  id: string
  tenantId: string
  branchId?: string
  customerId: string
  gymMembershipPlanId: string
  status: CustomerSubscriptionStatus
  startDate: string
  endDate: string
  price: number
  currency?: string
  usageData?: any
  cancelledAt?: string
  cancellationReason?: string
  cancellationNotes?: string
  autoRenew?: boolean
  nextBillingDate?: string
  createdAt: string
  updatedAt: string
  tenant?: Tenant
  branch?: Branch
  customer?: User
  gymMembershipPlan?: MembershipPlan
}

// Authentication
export interface AuthUser {
  id: string
  email: string
  role: Role
  tenantId: string
  accessLevel: AccessLevel
  branchAccess: {
    branchId: string
    accessLevel: AccessLevel
    permissions: Record<string, boolean>
    isPrimary: boolean
  }[]
}

// API Response Types
export interface ApiResponse<T> {
  data?: T
  message?: string
  error?: string
  statusCode?: number
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

// Business-specific profile types
export interface GymMemberProfile {
  id: string
  userId: string
  user?: User
  emergencyContactName?: string
  emergencyContactPhone?: string
  emergencyContactRelation?: string
  joinedDate?: string
  medicalConditions?: string
  fitnessGoals?: string
  preferredTrainer?: string
  trainerContactNumber?: string
  /** Shown without a photo: a key of lib/avatars.ts */
  avatar?: string | null
  /** Works at the place: taps for hours, needs no pass. */
  isStaff?: boolean
  /** Employee code, for people who work here. For others a number from an import. */
  externalMemberId?: string | null
  /** No fixed hours. */
  flexibleHours?: boolean
  /** Last day they worked here, YYYY-MM-DD. */
  endedOn?: string | null
  // Profile fields
  gender?: string
  height?: number
  weight?: number
  allergies?: any // JSON array
  lastVisit?: string
  dateOfBirth?: string
  totalVisits?: number
  fitnessLevel?: string
  notifications?: any // JSON object
  favoriteEquipment?: string
  averageVisitsPerWeek?: number
  preferredWorkoutTime?: string
  // Branch relationship fields
  primaryBranchId?: string
  primaryBranch?: Branch
  accessLevel?: 'SINGLE_BRANCH' | 'MULTI_BRANCH' | 'ALL_BRANCHES'
  // Historical data
  membershipHistory?: any // JSON field for past memberships
  // Access control fields
  cardStatus?: 'NO_CARD' | 'PENDING_CARD' | 'ACTIVE' | 'DISABLED'
  cardUid?: string
  cardAssignedAt?: string
  profileMetadata?: any // JSON field for additional dynamic data
  // Gym-level soft deletion fields
  deletedAt?: string
  deletedBy?: string
  deletionReason?: string
  deletionNotes?: string
  createdAt: string
  updatedAt: string
}


// Legacy business-specific data types (for backward compatibility)
export interface GymMemberData {
  membershipType: 'Gold' | 'Silver' | 'Platinum' | 'Basic'
  startDate: string
  endDate: string
  planFeatures: string[]
  trainerId?: string
}



// Form DTOs
export interface CreateTenantDto {
  name: string
  category: BusinessCategory
  address?: string
  phoneNumber?: string
  email?: string
  primaryColor?: string
  secondaryColor?: string
  websiteUrl?: string
  description?: string
}

export interface CreateUserDto {
  tenantId?: string // Used for header, not sent in body
  firstName: string
  lastName: string
  email?: string
  phoneNumber?: string
  role?: Role // Platform-level role
  photoUrl?: string
  notes?: string
  businessData?: any // Added to match backend DTO
}

export interface CreateBranchDto {
  tenantId: string
  name: string
  address?: string
  phoneNumber?: string
  email?: string
  branchData?: any
}
