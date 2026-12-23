import 'server-only';
import type { ReplaceableComponent } from '@mahkama/core';
import { aiAdapters } from '../ai/adapters';
import { professionalIdentity } from '../identity';
import { messaging } from '../messaging';
import { paymentGateway } from '../payments/gateway';
import { commercialRegister } from '../registers/commercial';
import { nationalIdDatabase } from '../registers/national-id';
import { signatureProvider } from '../signature/provider';

/** The replaceable components that exist in the code today (boot check, «مكونات بيئة العرض»). */
export function replaceableComponents(): ReplaceableComponent[] {
  return [messaging().component, professionalIdentity().component, signatureProvider().component, paymentGateway().component, commercialRegister().component, nationalIdDatabase().component];
}

/** What the boot check examines: those, and the adapters of the AI layer (Phase 8, lot 8أ), none of which may be a test's. */
export function bootComponents(): ReplaceableComponent[] {
  return [...replaceableComponents(), ...aiAdapters().map((a) => a.component)];
}
