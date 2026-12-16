export type DiffKind = "same" | "add" | "del";

export interface DiffLine {
  type: DiffKind;
  text: string;
  /** 1-based line number in the old text (same and del lines). */
  a?: number;
  /** 1-based line number in the new text (same and add lines). */
  b?: number;
}

export interface Diff {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** True when the change was too big to align line by line (shown as one removed + one added block). */
  coarse: boolean;
}

const MAX_CELLS = 6_000_000;

/** Line diff via longest common subsequence, after trimming the shared head and tail. */
export function diffLines(oldText: string, newText: string): Diff {
  const A = oldText.split("\n");
  const B = newText.split("\n");

  let head = 0;
  while (head < A.length && head < B.length && A[head] === B[head]) head++;
  let tail = 0;
  while (tail < A.length - head && tail < B.length - head && A[A.length - 1 - tail] === B[B.length - 1 - tail]) tail++;

  const a = A.slice(head, A.length - tail);
  const b = B.slice(head, B.length - tail);
  const out: DiffLine[] = [];
  for (let i = 0; i < head; i++) out.push({ type: "same", text: A[i], a: i + 1, b: i + 1 });

  let coarse = false;
  if (a.length * b.length > MAX_CELLS) {
    coarse = true;
    a.forEach((t, i) => out.push({ type: "del", text: t, a: head + i + 1 }));
    b.forEach((t, i) => out.push({ type: "add", text: t, b: head + i + 1 }));
  } else {
    // dp[i][j] = LCS length of a[i:] and b[j:]
    const w = b.length + 1;
    const dp = new Uint32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        out.push({ type: "same", text: a[i], a: head + i + 1, b: head + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        out.push({ type: "del", text: a[i], a: head + i + 1 });
        i++;
      } else {
        out.push({ type: "add", text: b[j], b: head + j + 1 });
        j++;
      }
    }
    for (; i < a.length; i++) out.push({ type: "del", text: a[i], a: head + i + 1 });
    for (; j < b.length; j++) out.push({ type: "add", text: b[j], b: head + j + 1 });
  }

  for (let k = 0; k < tail; k++) {
    const ai = A.length - tail + k;
    const bi = B.length - tail + k;
    out.push({ type: "same", text: A[ai], a: ai + 1, b: bi + 1 });
  }
  return {
    lines: out,
    added: out.filter((l) => l.type === "add").length,
    removed: out.filter((l) => l.type === "del").length,
    coarse,
  };
}

/** Collapse long unchanged stretches, keeping `ctx` lines around every change. */
export function foldDiff(lines: DiffLine[], ctx = 3): (DiffLine | { type: "fold"; hidden: number })[] {
  const keep = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.type !== "same") for (let k = Math.max(0, i - ctx); k <= Math.min(lines.length - 1, i + ctx); k++) keep[k] = true;
  });
  const out: (DiffLine | { type: "fold"; hidden: number })[] = [];
  let hidden = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (hidden) out.push({ type: "fold", hidden });
      hidden = 0;
      out.push(l);
    } else hidden++;
  });
  if (hidden) out.push({ type: "fold", hidden });
  return out;
}
