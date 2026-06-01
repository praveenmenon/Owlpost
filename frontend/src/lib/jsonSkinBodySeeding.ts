/** When true, bool/enum auto-seeding effects should not mutate body values. */
export function shouldSkipBodyFieldSeeding(skipSeeding: boolean): boolean {
  return skipSeeding;
}

/** After clear-all, reset skip flag on the next values update so normal seeding resumes. */
export function nextSkipSeedingAfterValuesChange(skipSeeding: boolean): boolean {
  return skipSeeding ? false : skipSeeding;
}
