// The options of a court select, one <optgroup> per category of courts (decision 134):
// the groups come from the server already ordered (groupCourtsByCategory), each with
// the label of its category read from the messages.

export interface CourtOptionGroup {
  /** the label of the category, from courts.category.* */
  readonly label: string;
  readonly courts: readonly { readonly id: string; readonly name: string }[];
}

export function CourtOptions({ groups }: { groups: readonly CourtOptionGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.courts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
