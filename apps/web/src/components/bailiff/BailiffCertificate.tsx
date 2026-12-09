"use client";

import { useId, useState } from "react";
import { apiPost, navigate } from "@/components/client/api";
import { errorText, tr, type Dict } from "@/components/client/messages";
import {
  clearRequestKey,
  requestKeyFor,
} from "@/components/client/request-key";
import { longDay } from "@/components/case/format";
import { FormError } from "@/components/forms/FormError";
import {
  isoToMoroccoLocal,
  moroccoLocalToIso,
} from "@/components/outages/morocco-time";
import { Button } from "@/components/ui/Button";
import {
  ConfirmDialog,
  type ConfirmLines,
} from "@/components/ui/ConfirmDialog";
import { Field, SelectInput, TextInput } from "@/components/ui/Field";

// «تحرير شهادة التسليم» (Phase 3, lot 6ب; arts. 84 to 86): the bailiff's certificate, written from his phone. The outcome
// first, then only the fields art. 85 or 86 requires for it, the date and hour (now to begin with, never after now),
// what he notes of the recipient's signature (open question 97: no drawn signature), the visa of a territorial
// collectivity, his signing secret, then the confirmation window states the effect. The server checks everything again.
// The platform's clock, not the phone's, tells «now»: the page hands over the instant it was read, which stays the
// default until the bailiff types another; the server refuses a date after its own now or before the acceptance.

export type CertificateOutcome = "served" | "refused" | "failed";
const OUTCOMES: readonly CertificateOutcome[] = ["served", "refused", "failed"];
const CAPACITIES = [
  "SELF",
  "COHABITANT",
  "LEGAL_REPRESENTATIVE",
  "SUBSTITUTE",
  "REGISTRY_OFFICE",
] as const;
const SIGNATURES = ["SIGNED", "UNABLE", "REFUSED"] as const;
const GROUNDS = ["UNKNOWN_AT_ADDRESS", "MOVED"] as const;
const VISAS = [
  "COUNCIL_PRESIDENT",
  "DIRECTOR_GENERAL",
  "SERVICES_DIRECTOR",
  "REGISTRY_OFFICE",
] as const;

export function BailiffCertificate({
  envelopeId,
  localAuthority,
  now,
  lines,
  dict,
}: {
  envelopeId: string;
  /** the party is a territorial collectivity: a delivery needs the visa of art. 84 */
  localAuthority: boolean;
  /** the instant the page was read, by the platform's clock (ISO) */
  now: string;
  /** the confirmation window of each outcome's act */
  lines: Readonly<Record<CertificateOutcome, ConfirmLines>>;
  dict: Dict;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) =>
    tr(dict, key, params);
  const id = useId().replace(/:/g, "");
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<CertificateOutcome | "">("");
  const [at, setAt] = useState("");
  const [atTouched, setAtTouched] = useState(false);
  const [name, setName] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [identityRefused, setIdentityRefused] = useState(false);
  const [capacity, setCapacity] = useState("");
  const [signature, setSignature] = useState("");
  const [ground, setGround] = useState("");
  const [visa, setVisa] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [done, setDone] = useState<{ tenthDay: string | null } | null>(null);
  const reset = () => {
    setOutcome("");
    setError(null);
    setConfirming(false);
  };

  const check = (): string | null => {
    if (outcome === "") return t("bailiff.certificate.missing.outcome");
    if ((atTouched ? moroccoLocalToIso(at) : now) === null)
      return t("bailiff.certificate.missing.occurredAt");
    if (
      outcome === "served" &&
      (name.trim() === "" || capacity === "" || signature === "")
    )
      return t("bailiff.certificate.missing.recipient");
    if (
      outcome === "refused" &&
      !identityRefused &&
      (name.trim() === "" || idNumber.trim() === "")
    )
      return t("bailiff.certificate.missing.refusal");
    if (outcome === "failed" && ground === "")
      return t("bailiff.certificate.missing.ground");
    if (outcome === "served" && localAuthority && visa === "")
      return t("bailiff.certificate.missing.visa");
    if (secret === "") return t("bailiff.certificate.missing.secret");
    return null;
  };

  const body = (): Record<string, unknown> => {
    // Untouched, «now» is the instant of the act itself, to the second: the minute's start could precede the acceptance.
    const occurredAt = atTouched ? moroccoLocalToIso(at) : now;
    const out: Record<string, unknown> = { occurredAt, secret };
    if (outcome === "served") {
      Object.assign(out, {
        recipientName: name.trim(),
        recipientCapacity: capacity,
        recipientSignature: signature,
      });
      if (idNumber.trim()) out.recipientIdNumber = idNumber.trim();
      if (localAuthority) out.localAuthorityVisa = visa;
    }
    if (outcome === "refused") {
      if (identityRefused) out.identityRefused = true;
      if (name.trim()) out.recipientName = name.trim();
      if (idNumber.trim()) out.recipientIdNumber = idNumber.trim();
    }
    if (outcome === "failed") out.ground = ground;
    return out;
  };

  const send = async () => {
    if (outcome === "") return;
    const code = `envelope.certificate.${outcome}`;
    setBusy(true);
    setDialogError(null);
    const res = await apiPost<{ tenthDay?: string }>(
      `/api/v1/envelopes/${envelopeId}/actions/${code}`,
      body(),
      { "Idempotency-Key": requestKeyFor(envelopeId, code) },
    );
    setBusy(false);
    setSecret("");
    if (!res.ok) {
      setDialogError(
        res.error.messageKey === "errors.ENVELOPE_NOT_AWAITING_CERTIFICATE"
          ? t("bailiff.certificate.error.ENVELOPE_NOT_AWAITING_CERTIFICATE")
          : errorText(dict, res.error.messageKey),
      );
      return;
    }
    clearRequestKey(envelopeId, code);
    setConfirming(false);
    if (outcome === "refused" && res.data.tenthDay) {
      // The tenth day is shown to the bailiff before the envelope leaves his box.
      setDone({ tenthDay: res.data.tenthDay });
      return;
    }
    navigate(window.location.pathname);
  };

  if (done) {
    return (
      <div
        role="status"
        className="mt-3 max-w-2xl rounded border border-line p-4"
      >
        <p className="font-semibold">{t("bailiff.certificate.done")}</p>
        {done.tenthDay ? (
          <p className="mt-2">
            {t("bailiff.certificate.tenthDay", { day: longDay(done.tenthDay) })}
          </p>
        ) : null}
        <div className="mt-4">
          <Button
            variant="primary"
            onClick={() => {
              navigate(window.location.pathname);
            }}
          >
            {t("bailiff.certificate.back")}
          </Button>
        </div>
      </div>
    );
  }

  if (!open) {
    return (
      <Button
        variant="primary"
        onClick={() => {
          setAt(isoToMoroccoLocal(Date.parse(now)));
          setAtTouched(false);
          setOpen(true);
        }}
      >
        {t("bailiff.certificate.open")}
      </Button>
    );
  }

  const refusedIdentity = outcome === "refused" && identityRefused;
  return (
    <form
      noValidate
      aria-labelledby={`${id}-title`}
      className="mt-2 w-full max-w-2xl border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h4 id={`${id}-title`} className="mb-2 text-lg font-semibold">
        {t("bailiff.certificate.title")}
      </h4>
      <p className="mb-4 text-sm text-text-muted">
        {t("bailiff.certificate.intro")}
      </p>
      <FormError text={error} />
      <fieldset className="mb-5">
        <legend className="mb-1.5 font-medium text-ink-900">
          {t("bailiff.certificate.outcome")}
        </legend>
        <ul>
          {OUTCOMES.map((o) => (
            <li key={o} className="flex min-h-11 items-center gap-2">
              <input
                id={`${id}-outcome-${o}`}
                type="radio"
                name="outcome"
                value={o}
                className="h-5 w-5"
                checked={outcome === o}
                onChange={() => {
                  setOutcome(o);
                  setError(null);
                }}
              />
              <label htmlFor={`${id}-outcome-${o}`}>
                {t(`case.certificate.outcome.${o}`)}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {outcome !== "" ? (
        <>
          <Field
            id={`${id}-at`}
            label={t("bailiff.certificate.occurredAt")}
            hint={t("bailiff.certificate.occurredAtHint")}
          >
            <TextInput
              id={`${id}-at`}
              type="datetime-local"
              required
              value={at}
              describedBy={`${id}-at-hint ${id}-at-error`}
              onChange={(e) => {
                setAt(e.target.value);
                setAtTouched(true);
              }}
            />
          </Field>
          {outcome === "refused" ? (
            <div className="mb-5 flex min-h-11 items-start gap-2">
              <input
                id={`${id}-identity`}
                type="checkbox"
                className="mt-1 h-5 w-5"
                aria-describedby={`${id}-identity-hint`}
                checked={identityRefused}
                onChange={(e) => {
                  setIdentityRefused(e.target.checked);
                }}
              />
              <div>
                <label
                  htmlFor={`${id}-identity`}
                  className="font-medium text-ink-900"
                >
                  {t("serviceOffice.paper.identityRefused")}
                </label>
                <p
                  id={`${id}-identity-hint`}
                  className="text-sm text-text-muted"
                >
                  {t("bailiff.certificate.identityRefusedHint")}
                </p>
              </div>
            </div>
          ) : null}
          {outcome === "served" || outcome === "refused" ? (
            <>
              <Field
                id={`${id}-name`}
                label={t(
                  outcome === "served"
                    ? "serviceOffice.paper.recipientName"
                    : "serviceOffice.paper.recipientNameRefused",
                )}
              >
                <TextInput
                  id={`${id}-name`}
                  autoComplete="off"
                  maxLength={120}
                  required={outcome === "served" || !refusedIdentity}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                  }}
                />
              </Field>
              <Field
                id={`${id}-idn`}
                label={t(
                  outcome === "served"
                    ? "serviceOffice.paper.recipientIdNumber"
                    : "serviceOffice.paper.recipientIdNumberRefused",
                )}
                hint={
                  outcome === "served" || refusedIdentity
                    ? t("serviceOffice.paper.recipientIdNumberOptional")
                    : undefined
                }
              >
                <TextInput
                  id={`${id}-idn`}
                  autoComplete="off"
                  maxLength={20}
                  dir="ltr"
                  required={outcome === "refused" && !refusedIdentity}
                  describedBy={
                    outcome === "served" || refusedIdentity
                      ? `${id}-idn-hint ${id}-idn-error`
                      : `${id}-idn-error`
                  }
                  value={idNumber}
                  onChange={(e) => {
                    setIdNumber(e.target.value);
                  }}
                />
              </Field>
            </>
          ) : null}
          {outcome === "served" ? (
            <>
              <Field
                id={`${id}-capacity`}
                label={t("serviceOffice.paper.capacity")}
                hint={t("serviceOffice.paper.capacityHint")}
              >
                <SelectInput
                  id={`${id}-capacity`}
                  required
                  value={capacity}
                  onChange={(e) => {
                    setCapacity(e.target.value);
                  }}
                >
                  <option value="">{t("serviceOffice.paper.choose")}</option>
                  {CAPACITIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`serviceOffice.paper.capacities.${c}`)}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field
                id={`${id}-signature`}
                label={t("serviceOffice.paper.signature")}
                hint={t("bailiff.certificate.signatureHint")}
              >
                <SelectInput
                  id={`${id}-signature`}
                  required
                  value={signature}
                  onChange={(e) => {
                    setSignature(e.target.value);
                  }}
                >
                  <option value="">{t("serviceOffice.paper.choose")}</option>
                  {SIGNATURES.map((s) => (
                    <option key={s} value={s}>
                      {t(`serviceOffice.paper.signatures.${s}`)}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              {localAuthority ? (
                <Field
                  id={`${id}-visa`}
                  label={t("serviceOffice.paper.visa")}
                  hint={t("serviceOffice.paper.visaHint")}
                >
                  <SelectInput
                    id={`${id}-visa`}
                    required
                    value={visa}
                    onChange={(e) => {
                      setVisa(e.target.value);
                    }}
                  >
                    <option value="">{t("serviceOffice.paper.choose")}</option>
                    {VISAS.map((v) => (
                      <option key={v} value={v}>
                        {t(`certificate.visa.${v}`)}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
              ) : null}
            </>
          ) : null}
          {outcome === "failed" ? (
            <Field
              id={`${id}-ground`}
              label={t("serviceOffice.paper.ground")}
              hint={t("serviceOffice.paper.groundHint")}
            >
              <SelectInput
                id={`${id}-ground`}
                required
                value={ground}
                onChange={(e) => {
                  setGround(e.target.value);
                }}
              >
                <option value="">{t("serviceOffice.paper.choose")}</option>
                {GROUNDS.map((g) => (
                  <option key={g} value={g}>
                    {t(`serviceOffice.paper.grounds.${g}`)}
                  </option>
                ))}
              </SelectInput>
            </Field>
          ) : null}
          <Field
            id={`${id}-secret`}
            label={t("case.act.secret")}
            hint={t("bailiff.certificate.secretHint")}
          >
            <TextInput
              id={`${id}-secret`}
              type="password"
              autoComplete="off"
              maxLength={200}
              dir="ltr"
              required
              describedBy={`${id}-secret-hint ${id}-secret-error`}
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value);
              }}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              onClick={() => {
                const problem = check();
                setError(problem);
                if (problem === null) {
                  setDialogError(null);
                  setConfirming(true);
                }
              }}
            >
              {t("bailiff.certificate.sign")}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setOpen(false);
                reset();
              }}
            >
              {t("bailiff.certificate.close")}
            </Button>
          </div>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            busy={busy}
            lines={lines[outcome]}
            onConfirm={() => void send()}
            error={dialogError}
          />
        </>
      ) : (
        <Button
          variant="quiet"
          onClick={() => {
            setOpen(false);
            reset();
          }}
        >
          {t("bailiff.certificate.close")}
        </Button>
      )}
    </form>
  );
}
