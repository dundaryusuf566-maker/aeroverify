/**
 * Process-wide lock for jobs that fly the REAL ArduPilot SITL (flight test, fidelity benchmark).
 * Only one may command the vehicle at a time.
 */
let currentJob: string | null = null;

export function currentSitlJob(): string | null {
  return currentJob;
}

export function acquireSitlLock(job: string): void {
  if (currentJob) {
    throw new Error(`Gerçek SITL şu anda "${currentJob}" tarafından kullanılıyor; bitmesini bekleyin.`);
  }
  currentJob = job;
}

export function releaseSitlLock(job: string): void {
  if (currentJob === job) currentJob = null;
}
