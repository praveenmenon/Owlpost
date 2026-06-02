/** When true, bool/enum auto-seeding effects should not mutate body values. */
export function shouldSkipBodyFieldSeeding(skipSeeding: boolean): boolean {
  return skipSeeding;
}
