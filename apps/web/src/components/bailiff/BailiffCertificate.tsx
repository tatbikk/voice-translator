"use client";

import { useId, useRef, useState } from "react";
import { apiPostBytes, navigate } from "@/components/client/api";
import { errorText, tr, type Dict } from "@/components/client/messages";
import {
  clearRequestKey,
  requestKeyFor,
} from "@/components/client/request-key";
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
import { Field, TextInput } from "@/components/ui/Field";

// «إيداع شهادة التسليم» (Phase 3, lot 6ب-2; decision 142; art. 85): the bailiff writes the certificate by hand in the
// field, so he files its scan with the date and hour of his act, the note he wrote on it, and his signing secret. The
// platform's clock, not the phone's, tells «now»: the page hands over the instant it was read, which stays the default
// until he types another. The filing has no effect of its own: the rapporteur reads the scan and draws it. The scan
// travels as the body of the upload and the three fields in the header «X-Certificate», never in the URL; the server
// checks everything again.

const NOTE_MAX = 1000;

/** Base64url of the UTF-8 bytes of a JSON text, without padding (personal data stays out of the URL). */
function base64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const CODE = "envelope.certificate.file";

export function BailiffCertificate({
  envelopeId,
  localAuthority,
  now,
  maxMb,
  lines,
  dict,
}: {
  envelopeId: string;
  /** the party is a territorial collectivity: the warning of art. 84 is shown beside the form */
  localAuthority: boolean;
  /** the instant the page was read, by the platform's clock (ISO) */
  now: string;
  /** the largest scan, in megabytes */
  maxMb: number;
  /** the confirmation window of the act */
  lines: ConfirmLines;
  dict: Dict;
}) {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) =>
    tr(dict, key, params);
  const id = useId().replace(/:/g, "");
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState("");
  const [atTouched, setAtTouched] = useState(false);
  const [note, setNote] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  // Untouched, «now» is the instant of the act itself, to the second: the minute's start could precede the acceptance.
  const actAt = (): string | null => (atTouched ? moroccoLocalToIso(at) : now);
  const scan = (): File | null => fileRef.current?.files?.[0] ?? null;

  const check = (): string | null => {
    if (scan() === null) return t("bailiff.certificate.missing.file");
    if (actAt() === null) return t("bailiff.certificate.missing.occurredAt");
    if (note.trim() === "" || note.length > NOTE_MAX)
      return t("bailiff.certificate.missing.note", { max: NOTE_MAX });
    if (secret === "") return t("bailiff.certificate.missing.secret");
    return null;
  };

  const send = async () => {
    const file = scan();
    const when = actAt();
    if (file === null || when === null) return;
    setBusy(true);
    setDialogError(null);
    const res = await apiPostBytes(
      `/api/v1/envelopes/${envelopeId}/uploads/${CODE}`,
      { name: file.name },
      file,
      {
        "Idempotency-Key": requestKeyFor(envelopeId, CODE),
        "X-Certificate": base64Url(
          JSON.stringify({ actAt: when, note: note.trim(), secret }),
        ),
      },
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
    clearRequestKey(envelopeId, CODE);
    setConfirming(false);
    navigate(window.location.pathname);
  };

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
      {localAuthority ? (
        <p className="mb-4 text-sm font-semibold">
          {t("bailiff.certificate.localAuthorityHint")}
        </p>
      ) : null}
      <FormError text={error} />
      <div className="mb-5">
        <label
          htmlFor={`${id}-scan`}
          className="mb-1.5 block font-medium text-ink-900"
        >
          {t("bailiff.certificate.file")}
        </label>
        <p id={`${id}-scan-hint`} className="mb-2 text-sm text-text-muted">
          {t("bailiff.certificate.fileHint", { size: maxMb })}
        </p>
        <input
          id={`${id}-scan`}
          ref={fileRef}
          name="scan"
          type="file"
          accept="application/pdf,image/*"
          aria-describedby={`${id}-scan-hint`}
        />
      </div>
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
      <div className="mb-5">
        <label
          htmlFor={`${id}-note`}
          className="mb-1.5 block font-medium text-ink-900"
        >
          {t("bailiff.certificate.note")}
        </label>
        <p id={`${id}-note-hint`} className="mb-2 text-sm text-text-muted">
          {t("bailiff.certificate.noteHint", { max: NOTE_MAX })}
        </p>
        <textarea
          id={`${id}-note`}
          rows={4}
          maxLength={NOTE_MAX}
          required
          aria-describedby={`${id}-note-hint`}
          className="block w-full min-h-11 rounded border border-line-strong bg-paper px-3 py-2 text-base"
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
      </div>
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
            setError(null);
            setConfirming(false);
          }}
        >
          {t("bailiff.certificate.close")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        busy={busy}
        lines={lines}
        onConfirm={() => void send()}
        error={dialogError}
      />
    </form>
  );
}
