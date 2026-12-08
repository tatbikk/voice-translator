// The binding of the lawyer's signature of an electronic draft (decision 115;
// Phase 2 memo, row 31). The provider signs the SHA-256 of the fixed copy only:
// what art. 76 asks to be signed, and what the circle and «شهادة توقيع» compare
// with the document's bytes. The platform binds the signature, besides, to what
// the lawyer saw when he signed: the copy, the court, the case type, the whole
// card, the bailiff he designated, and every application original and exhibit
// with its declared nature, its pages, its title and the place of its paper
// original. A change to any of these voids the signature; the payment receipt,
// printed after the fee is paid, the attestations and the defendant's locality
// do not. The binding holds identifiers and digests only, never the card's text
// (memo row 25). One pure function, used by the signature, the opening of the
// payment, its settlement, the registration and every edit of the draft.
import { createHash } from 'node:crypto';
import { canonicalJson, type FilingCard } from './card';

export interface BoundDocument {
  readonly id: string;
  readonly kind: 'APPLICATION_ORIGINAL' | 'APPLICATION_COPY' | 'EXHIBIT' | 'PAYMENT_RECEIPT';
  readonly sha256: string;
  readonly declaredNature: string | null;
  readonly pageCount: number | null;
  readonly title: string | null;
  readonly paperOriginalLocation: string | null;
}

export interface SignatureBindingInput {
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly courtId: string | null;
  readonly caseType: string | null;
  readonly card: FilingCard;
  readonly designatedBailiffUserId: string | null;
  /** the draft's documents not removed */
  readonly documents: readonly BoundDocument[];
}

export interface SignatureBinding {
  readonly version: 1;
  readonly channel: 'ELECTRONIC' | 'PAPER';
  readonly courtId: string | null;
  readonly caseType: string | null;
  readonly cardDigest: string;
  readonly designatedBailiffUserId: string | null;
  readonly copy: { readonly id: string; readonly sha256: string } | null;
  readonly documents: readonly {
    readonly id: string;
    readonly kind: 'APPLICATION_ORIGINAL' | 'EXHIBIT';
    readonly sha256: string;
    readonly declaredNature: string | null;
    readonly pageCount: number | null;
    readonly titleDigest: string | null;
    readonly locationDigest: string | null;
  }[];
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const digestOf = (text: string | null) => (text === null ? null : sha256(text));

export function signatureBinding(input: SignatureBindingInput): SignatureBinding {
  const copy = input.documents.find((d) => d.kind === 'APPLICATION_COPY') ?? null;
  const documents = input.documents
    .filter((d): d is BoundDocument & { kind: 'APPLICATION_ORIGINAL' | 'EXHIBIT' } => d.kind === 'APPLICATION_ORIGINAL' || d.kind === 'EXHIBIT')
    .map((d) => ({
      id: d.id,
      kind: d.kind,
      sha256: d.sha256,
      declaredNature: d.declaredNature,
      pageCount: d.pageCount,
      titleDigest: digestOf(d.title),
      locationDigest: digestOf(d.paperOriginalLocation),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    version: 1,
    channel: input.channel,
    courtId: input.courtId,
    caseType: input.caseType,
    cardDigest: sha256(canonicalJson(input.card)),
    designatedBailiffUserId: input.designatedBailiffUserId,
    copy: copy ? { id: copy.id, sha256: copy.sha256 } : null,
    documents,
  };
}

/** The SHA-256 of the binding in its canonical form: what a stored signature is compared with. */
export function signatureBindingDigest(input: SignatureBindingInput): string {
  return sha256(canonicalJson(signatureBinding(input)));
}
