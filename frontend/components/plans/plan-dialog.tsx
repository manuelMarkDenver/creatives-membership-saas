'use client'

import { useState } from 'react'
import { toast } from 'react-toastify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Plan, PLAN_KINDS, planError, usePlanActions } from '@/lib/hooks/use-plans'

/** Add a plan, or change one. Mount it only while open, so it starts fresh. */
export function PlanDialog({ plan, onClose }: { plan?: Plan; onClose: () => void }) {
  const { save } = usePlanActions()
  const [name, setName] = useState(plan?.name ?? '')
  const [price, setPrice] = useState(plan ? String(Number(plan.price)) : '')
  const [type, setType] = useState(plan?.type ?? 'MONTHLY')
  const [duration, setDuration] = useState(String(plan?.duration ?? 30))
  const [description, setDescription] = useState(plan?.description ?? '')
  const [benefits, setBenefits] = useState((plan?.benefits ?? []).join('\n'))

  const pickKind = (value: string) => {
    setType(value)
    const days = PLAN_KINDS.find((k) => k.value === value)?.days
    if (days) setDuration(String(days))
  }

  const ready = !!name.trim() && Number(price) > 0 && Number.isInteger(Number(duration)) && Number(duration) > 0

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    save.mutate(
      {
        id: plan?.id,
        data: {
          name: name.trim(),
          price: Number(price),
          type,
          duration: Number(duration),
          description: description.trim(),
          benefits: benefits.split('\n').map((b) => b.trim()).filter(Boolean),
        },
      },
      {
        onSuccess: () => {
          toast.success(plan ? 'Saved' : `Added "${name.trim()}"`)
          onClose()
        },
        onError: (error) => toast.error(planError(error, 'Could not save the plan')),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{plan ? 'Edit plan' : 'Add plan'}</DialogTitle>
            <DialogDescription>
              {plan ? 'Passes already sold keep their price and dates.' : 'What people can buy, for how much and how long.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="plan-name">Name</Label>
            <Input id="plan-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Monthly" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-kind">Kind</Label>
            <Select value={type} onValueChange={pickKind}>
              <SelectTrigger id="plan-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLAN_KINDS.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="plan-price">Price (₱)</Label>
              <Input
                id="plan-price"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plan-days">Days</Label>
              <Input
                id="plan-days"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-about">Description (optional)</Label>
            <Input id="plan-about" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-benefits">What&apos;s included, one per line (optional)</Label>
            <Textarea id="plan-benefits" rows={3} value={benefits} onChange={(e) => setBenefits(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {plan ? 'Save' : 'Add plan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
