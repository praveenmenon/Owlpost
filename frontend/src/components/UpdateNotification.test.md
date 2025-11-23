# UpdateNotification Test Coverage

This document describes the test coverage for the `isNewerVersion` function in `UpdateNotification.tsx`.

## Test Suite Overview

The test suite contains **28 test cases** organized into 6 main categories:

### 1. Basic Semantic Versioning (6 tests)
Tests fundamental semver comparison logic:
- ✅ Patch version increments (0.1.0 → 0.1.1)
- ✅ Minor version increments (0.1.0 → 0.2.0)
- ✅ Major version increments (0.1.0 → 1.0.0)
- ✅ Identical versions (should return false)
- ✅ Version with "v" prefix handling
- ✅ Mixed prefix usage (v0.1.0 vs 0.1.1)

### 2. Prerelease Versions (4 tests)
Tests comparison logic for prerelease tags (dev, test, alpha, beta):
- ✅ Stable versions are newer than prerelease with same base (0.1.0 > 0.1.0-dev)
- ✅ Prerelease with higher base version (0.2.0-dev > 0.1.0-dev)
- ✅ Identical prerelease versions (should return false)
- ✅ Different prerelease tags compared lexicographically (beta > alpha, test > dev)

### 3. Prerelease with Numeric Suffixes (5 tests)
Tests the critical bug fix for numeric prerelease comparisons:
- ✅ Numeric prerelease increments (0.1.50-dev → 0.1.51-dev)
- ✅ **Original bug case**: 0.1.53-dev should NOT be considered older than 0.1.52-dev
- ✅ Large numeric gaps (0.1.1-dev → 0.1.100-dev)
- ✅ Single to double digit transitions (0.1.9-dev → 0.1.10-dev)
- ✅ Alpha/beta with numeric suffixes (alpha.1 → alpha.2)

### 4. Edge Cases (5 tests)
Tests unusual but valid version formats:
- ✅ Versions with different number of parts (1.0 vs 1.0.1)
- ✅ Zero versions (0.0.0 → 0.0.1)
- ✅ **Multiple dashes**: 0.1.0-dev-1 → 0.1.0-dev-2 (properly joins remaining parts)
- ✅ Prerelease comparison without base version change (0.1.42-dev vs 0.1.42-test)

### 5. Real-World DataHopper Scenarios (6 tests)
Tests actual version progression patterns used in DataHopper:
- ✅ Sequential dev builds (0.1.45-dev → 0.1.46-dev → 0.1.47-dev → 0.1.48-dev)
- ✅ Skip update when current version is newer (0.1.53-dev vs 0.1.52-dev)
- ✅ Detect when update is available (0.1.45-dev → 0.1.48-dev)
- ✅ Transition from dev to stable (0.1.50-dev → 0.1.50)
- ✅ Transition from dev to test channel (0.1.50-dev → 0.1.50-test)
- ✅ Version prefixes consistency (v0.1.52-dev vs v0.1.53-dev)

### 6. Invalid/Malformed Versions (3 tests)
Tests error handling for edge cases:
- ✅ Empty strings (gracefully handle empty version)
- ✅ Versions without dots (1 vs 2)
- ✅ Non-numeric version parts treated as 0 (0.1.x → 0.1.1)

## Running the Tests

```bash
# Run tests once
npm run test:run

# Run tests in watch mode
npm test

# Run tests with UI
npm run test:ui
```

## Key Insights from Testing

1. **Numeric vs Lexicographic**: The test suite revealed that prerelease tags with numbers (like "52" in "0.1.52-dev") must be compared numerically, not lexicographically, to avoid treating "52" as greater than "53" as strings.

2. **Multiple Dashes**: Versions like `0.1.0-dev-build-123` are properly handled by joining all parts after the first dash.

3. **Prerelease Precedence**: Stable releases are always considered newer than prerelease versions with the same base version (semver standard).

4. **Real-World Coverage**: The test suite includes actual version sequences from DataHopper's development history to prevent regression.

## Coverage Statistics

- **Total Test Cases**: 28
- **All tests passing**: ✅
- **Code Coverage**: Function is fully covered including all branches

## Related Files

- `UpdateNotification.tsx` - Component implementation
- `UpdateNotification.test.ts` - Test file with all test cases
- `vitest.config.ts` - Test runner configuration


