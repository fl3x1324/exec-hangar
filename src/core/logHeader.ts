/**
 * Which game build wrote a Game.log, from its first lines:
 *   <...> FileVersion: 4.10.201.48085
 *   <...> Branch: sc-alpha-4.10.2
 *   <...> Changelist: 13220821
 * Backups are also named "Game Build(13220821) 29 Nov 26 (...).log".
 */

export interface LogBuild {
  /** "4.10.2" (from the branch name). */
  patch: string | null
  /** "4.10": what players call the patch line; storage wipes usually come with these. */
  release: string | null
  changelist: number | null
}

export function parseLogHeader(head: string, fileName = ''): LogBuild {
  const branch = /Branch: sc-alpha-(\d+)\.(\d+)(?:\.(\d+))?/.exec(head)
  const cl = /Changelist: (\d+)/.exec(head)?.[1] ?? /Build\((\d+)\)/.exec(fileName)?.[1]
  return {
    patch: branch ? `${branch[1]}.${branch[2]}.${branch[3] ?? '0'}` : null,
    release: branch ? `${branch[1]}.${branch[2]}` : null,
    changelist: cl ? Number(cl) : null,
  }
}

/** Numeric version order: "4.9" < "4.10". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** "4.10" matches 4.10.0 and 4.10.2; "4.10.2" matches only 4.10.2. */
export function matchesPatch(b: LogBuild, want: string): boolean {
  if (!b.patch) return false
  return b.patch === want || b.patch.startsWith(`${want}.`) || compareVersions(b.patch, want) === 0
}

/** The newest release line among these logs ("4.10"), or null. */
export function latestRelease(builds: readonly LogBuild[]): string | null {
  let best: string | null = null
  for (const b of builds) if (b.release && (!best || compareVersions(b.release, best) > 0)) best = b.release
  return best
}
