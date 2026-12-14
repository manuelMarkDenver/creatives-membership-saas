/**
 * Business-specific data interfaces for different tenant types
 * These define the structure of the businessData JSON field
 */

export interface BaseBusinessData {
  type: string;
}

// GYM Business Data
export interface GymMemberData extends BaseBusinessData {
  type: 'gym_member';
  membershipType: 'Basic' | 'Premium' | 'Gold' | 'Platinum';
  startDate: string; // ISO date string
  endDate: string; // ISO date string - THIS IS THE EXPIRATION
  planFeatures: string[];
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  medicalNotes?: string;
  paymentStatus?: 'current' | 'overdue' | 'suspended';
}

// Union type for all business data
export type BusinessData = GymMemberData;

// Helper functions
export function isGymMember(data: BusinessData): data is GymMemberData {
  return data.type === 'gym_member';
}
