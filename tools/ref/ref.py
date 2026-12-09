#!/usr/bin/env python3
"""Print only the part of a reference document that a task needs.

The build sessions read the law, the conception, the study, the prompt, the
plan, the decisions, the open questions, the findings and the glossary through
this tool, so that a whole document never enters a session's context
(docs/working-method.md, section 12). Standard library only.

Usage:
  python3 -I tools/ref/ref.py DOC SELECTOR [SELECTOR ...]

DOC is an alias (see ALIASES), phaseN (docs/phases/phase-N.md), or a path.

SELECTOR:
  outline        headings of DOC with their line numbers (without the
                 numbered items: articles, decisions, questions)
  N or N-M       law: articles; decisions: decisions; questions: questions
  @TEXT          every section whose heading contains TEXT
  LN-M           lines N to M
  TEXT           every line containing TEXT (table rows of findings,
                 glossary, map), with the table's header row
Each printed block starts with FILE:LINE, so it can be cited.
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

ALIASES = {
    "law": "docs/law-58-25.md",
    "prompt": "docs/build-prompt.md",
    "conception": "docs/ai-conception.md",
    "map": "docs/ai-conception-map.md",
    "study": "docs/study.md",
    "plan": "docs/project-plan.md",
    "decisions": "docs/decisions.md",
    "questions": "docs/open-questions.md",
    "findings": "docs/security/findings.md",
    "glossary": "docs/glossary.md",
    "state": "docs/STATE.md",
    "method": "docs/working-method.md",
}

# Heading patterns of the numbered items, as written in the documents.
NUMBERED = {
    "docs/law-58-25.md": re.compile(r"^المادة\s+(\d+)(?:\s|$)"),
    "docs/decisions.md": re.compile(r"^(\d+)\.\s"),
    "docs/open-questions.md": re.compile(r"^س(\d+)\.\s"),
}

HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
MAX_CHARS = 40000


def resolve(doc):
    if doc in ALIASES:
        return ALIASES[doc]
    match = re.fullmatch(r"phase-?(\d+)", doc)
    if match:
        return "docs/phases/phase-%s.md" % match.group(1)
    return doc


def headings(lines):
    """Return (index, level, text) for every markdown heading."""
    found = []
    for index, line in enumerate(lines):
        match = HEADING.match(line)
        if match:
            found.append((index, len(match.group(1)), match.group(2).strip()))
    return found


def section_end(lines, heads, position):
    index, level, _ = heads[position]
    for later_index, later_level, _ in heads[position + 1:]:
        if later_level <= level:
            return later_index
    return len(lines)


def block(rel, lines, start, end):
    body = "\n".join(lines[start:end]).rstrip()
    return "%s:%d\n%s" % (rel, start + 1, body)


def numbered(rel, lines, heads, selector):
    pattern = NUMBERED.get(rel)
    if not pattern:
        return None
    match = re.fullmatch(r"(\d+)(?:-(\d+))?", selector)
    if not match:
        return None
    low = int(match.group(1))
    high = int(match.group(2) or low)
    wanted = set(range(low, high + 1))
    out = []
    for position, (index, _, text) in enumerate(heads):
        found = pattern.match(text)
        if found and int(found.group(1)) in wanted:
            out.append(block(rel, lines, index, section_end(lines, heads, position)))
            wanted.discard(int(found.group(1)))
    for missing in sorted(wanted):
        out.append("%s: %d not found" % (rel, missing))
    return out


def select(rel, lines, heads, selector):
    if selector == "outline":
        pattern = NUMBERED.get(rel)
        rows = ["%s:%d %s %s" % (rel, i + 1, "#" * lvl, text) for i, lvl, text in heads
                if not (pattern and pattern.match(text))]
        return ["\n".join(rows)]
    by_number = numbered(rel, lines, heads, selector)
    if by_number is not None:
        return by_number
    match = re.fullmatch(r"L(\d+)-(\d+)", selector)
    if match:
        start = max(int(match.group(1)) - 1, 0)
        return [block(rel, lines, start, min(int(match.group(2)), len(lines)))]
    if selector.startswith("@"):
        text = selector[1:]
        out = [block(rel, lines, index, section_end(lines, heads, position))
               for position, (index, _, title) in enumerate(heads) if text in title]
        return out or ["%s: no heading contains %r" % (rel, text)]
    out = []
    header_printed = set()
    for index, line in enumerate(lines):
        if selector in line:
            if line.startswith("|"):
                header = index
                while header > 0 and lines[header - 1].startswith("|"):
                    header -= 1
                if header != index and header not in header_printed:
                    out.append("%s:%d\n%s" % (rel, header + 1, lines[header]))
                    header_printed.add(header)
            out.append("%s:%d\n%s" % (rel, index + 1, line))
    return out or ["%s: no line contains %r" % (rel, selector)]


def main(argv):
    if len(argv) < 2:
        sys.stdout.write(__doc__)
        return 2
    rel = resolve(argv[0])
    path = os.path.join(ROOT, rel)
    if not os.path.isfile(path):
        sys.stderr.write("no such document: %s\n" % rel)
        return 2
    with open(path, encoding="utf-8") as handle:
        lines = handle.read().split("\n")
    heads = headings(lines)
    out = []
    for selector in argv[1:]:
        out.extend(select(rel, lines, heads, selector))
    text = "\n\n".join(out)
    if len(text) > MAX_CHARS:
        text = text[:MAX_CHARS] + "\n\n[cut at %d characters: narrow the selector]" % MAX_CHARS
    sys.stdout.write(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
