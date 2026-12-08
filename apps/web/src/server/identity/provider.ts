import 'server-only';
import type { ReplaceableComponent, RoleCode, VerificationStatus } from '@mahkama/core';

// Internal interface of professional-identity verification: is this person
// really a lawyer registered with a bar, a bailiff, an expert…? Today a
// simulated register answers «تم التحقق (محاكاة)»; later the national digital
// identity and the registers of the professional bodies, behind this interface.

export interface IdentityCheckRequest {
  readonly role: RoleCode;
  readonly fullName: string;
  readonly email: string;
  readonly organizationName: string | null;
  /**
   * The national identity number of a litigant's account, checked with the name (review of decision 115,
   * SEC-115-01): the one thing that binds him to the plaintiff he files as. Null for every other role.
   */
  readonly nationalIdNumber: string | null;
}

export interface IdentityCheckResult {
  readonly status: VerificationStatus;
  readonly source: string;
}

export interface ProfessionalIdentityProvider {
  readonly component: ReplaceableComponent;
  verify(request: IdentityCheckRequest): Promise<IdentityCheckResult>;
}
