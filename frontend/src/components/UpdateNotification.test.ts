import { describe, it, expect } from 'vitest';

// Simple semver comparison: returns true if newVersion > currentVersion
function isNewerVersion(currentVersion: string, newVersion: string): boolean {
  const cleanCurrent = currentVersion.replace(/^v/, '');
  const cleanNew = newVersion.replace(/^v/, '');
  
  // Split version and prerelease parts (handle multiple dashes by joining the rest)
  const currentSplit = cleanCurrent.split('-');
  const newSplit = cleanNew.split('-');
  const currentBase = currentSplit[0];
  const currentPre = currentSplit.slice(1).join('-');
  const newBase = newSplit[0];
  const newPre = newSplit.slice(1).join('-');
  
  // Compare base version (0.1.42 vs 0.1.41)
  const currentParts = currentBase.split('.').map(Number);
  const newParts = newBase.split('.').map(Number);
  
  for (let i = 0; i < Math.max(currentParts.length, newParts.length); i++) {
    const curr = currentParts[i] || 0;
    const newV = newParts[i] || 0;
    if (newV > curr) return true;
    if (newV < curr) return false;
  }
  
  // Base versions are equal - check prerelease
  // No prerelease (stable) > prerelease (dev/test)
  if (!currentPre && newPre) return false; // stable > prerelease
  if (currentPre && !newPre) return true;   // prerelease < stable
  if (currentPre && newPre && currentPre !== newPre) {
    // Both have prerelease - extract any numeric suffix for comparison
    // e.g., "dev" vs "dev", "52" vs "53", "alpha.1" vs "alpha.2"
    const currentPreNum = parseInt(currentPre.match(/\d+/)?.[0] || '0', 10);
    const newPreNum = parseInt(newPre.match(/\d+/)?.[0] || '0', 10);
    
    // If both have numeric parts, compare numerically
    if (currentPreNum > 0 || newPreNum > 0) {
      return newPreNum > currentPreNum;
    }
    
    // Otherwise, compare lexicographically
    return newPre > currentPre;
  }
  
  // Versions are identical
  return false;
}

describe('isNewerVersion', () => {
  describe('Basic semantic versioning', () => {
    it('should detect patch version increment', () => {
      expect(isNewerVersion('0.1.0', '0.1.1')).toBe(true);
      expect(isNewerVersion('0.1.1', '0.1.0')).toBe(false);
    });

    it('should detect minor version increment', () => {
      expect(isNewerVersion('0.1.0', '0.2.0')).toBe(true);
      expect(isNewerVersion('0.2.0', '0.1.0')).toBe(false);
    });

    it('should detect major version increment', () => {
      expect(isNewerVersion('0.1.0', '1.0.0')).toBe(true);
      expect(isNewerVersion('1.0.0', '0.1.0')).toBe(false);
    });

    it('should return false for identical versions', () => {
      expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
      expect(isNewerVersion('0.1.42', '0.1.42')).toBe(false);
    });

    it('should handle version with "v" prefix', () => {
      expect(isNewerVersion('v0.1.0', 'v0.1.1')).toBe(true);
      expect(isNewerVersion('v0.1.1', 'v0.1.0')).toBe(false);
      expect(isNewerVersion('v1.0.0', 'v1.0.0')).toBe(false);
    });

    it('should handle mixed prefix usage', () => {
      expect(isNewerVersion('v0.1.0', '0.1.1')).toBe(true);
      expect(isNewerVersion('0.1.0', 'v0.1.1')).toBe(true);
    });
  });

  describe('Prerelease versions (dev, test, alpha, beta)', () => {
    it('should detect stable version as newer than prerelease with same base', () => {
      expect(isNewerVersion('0.1.0-dev', '0.1.0')).toBe(true);
      expect(isNewerVersion('0.1.0', '0.1.0-dev')).toBe(false);
      expect(isNewerVersion('1.0.0-beta', '1.0.0')).toBe(true);
    });

    it('should detect prerelease with higher base version as newer', () => {
      expect(isNewerVersion('0.1.0-dev', '0.2.0-dev')).toBe(true);
      expect(isNewerVersion('0.2.0-dev', '0.1.0-dev')).toBe(false);
    });

    it('should return false for identical prerelease versions', () => {
      expect(isNewerVersion('0.1.0-dev', '0.1.0-dev')).toBe(false);
      expect(isNewerVersion('1.0.0-alpha', '1.0.0-alpha')).toBe(false);
    });

    it('should compare different prerelease tags lexicographically', () => {
      expect(isNewerVersion('0.1.0-alpha', '0.1.0-beta')).toBe(true);
      expect(isNewerVersion('0.1.0-beta', '0.1.0-alpha')).toBe(false);
      expect(isNewerVersion('0.1.0-dev', '0.1.0-test')).toBe(true);
      expect(isNewerVersion('0.1.0-test', '0.1.0-dev')).toBe(false);
    });
  });

  describe('Prerelease versions with numeric suffixes', () => {
    it('should detect numeric prerelease increment', () => {
      expect(isNewerVersion('0.1.50-dev', '0.1.51-dev')).toBe(true);
      expect(isNewerVersion('0.1.51-dev', '0.1.50-dev')).toBe(false);
    });

    it('should handle the original bug case (0.1.53-dev vs 0.1.52-dev)', () => {
      expect(isNewerVersion('0.1.53-dev', '0.1.52-dev')).toBe(false);
      expect(isNewerVersion('0.1.52-dev', '0.1.53-dev')).toBe(true);
    });

    it('should handle large numeric gaps', () => {
      expect(isNewerVersion('0.1.1-dev', '0.1.100-dev')).toBe(true);
      expect(isNewerVersion('0.1.99-dev', '0.1.100-dev')).toBe(true);
    });

    it('should handle single digit to double digit transitions', () => {
      expect(isNewerVersion('0.1.9-dev', '0.1.10-dev')).toBe(true);
      expect(isNewerVersion('0.1.10-dev', '0.1.9-dev')).toBe(false);
    });

    it('should handle alpha/beta with numeric suffixes', () => {
      expect(isNewerVersion('1.0.0-alpha.1', '1.0.0-alpha.2')).toBe(true);
      expect(isNewerVersion('1.0.0-alpha.2', '1.0.0-alpha.1')).toBe(false);
      expect(isNewerVersion('1.0.0-beta.5', '1.0.0-beta.10')).toBe(true);
    });
  });

  describe('Edge cases', () => {
    it('should handle versions with different number of parts', () => {
      expect(isNewerVersion('1.0', '1.0.1')).toBe(true);
      expect(isNewerVersion('1.0.0', '1.0.1')).toBe(true);
      expect(isNewerVersion('1', '1.0.1')).toBe(true);
    });

    it('should handle zero versions', () => {
      expect(isNewerVersion('0.0.0', '0.0.1')).toBe(true);
      expect(isNewerVersion('0.0.1', '0.0.0')).toBe(false);
    });

    it('should handle version strings with multiple dashes', () => {
      expect(isNewerVersion('0.1.0-dev-build', '0.1.0-dev-build')).toBe(false);
      expect(isNewerVersion('0.1.0-dev-1', '0.1.0-dev-2')).toBe(true);
    });

    it('should handle prerelease without base version change', () => {
      expect(isNewerVersion('0.1.42-dev', '0.1.42-test')).toBe(true);
      expect(isNewerVersion('0.1.42-test', '0.1.42-dev')).toBe(false);
    });
  });

  describe('Real-world DataHopper scenarios', () => {
    it('should correctly compare sequential dev builds', () => {
      expect(isNewerVersion('0.1.45-dev', '0.1.46-dev')).toBe(true);
      expect(isNewerVersion('0.1.46-dev', '0.1.47-dev')).toBe(true);
      expect(isNewerVersion('0.1.47-dev', '0.1.48-dev')).toBe(true);
    });

    it('should detect when current version is newer (skip update)', () => {
      expect(isNewerVersion('0.1.53-dev', '0.1.52-dev')).toBe(false);
      expect(isNewerVersion('0.1.50-dev', '0.1.45-dev')).toBe(false);
    });

    it('should detect when update is available', () => {
      expect(isNewerVersion('0.1.45-dev', '0.1.48-dev')).toBe(true);
      expect(isNewerVersion('0.1.50-dev', '0.1.52-dev')).toBe(true);
    });

    it('should handle transition from dev to stable release', () => {
      expect(isNewerVersion('0.1.50-dev', '0.1.50')).toBe(true);
      expect(isNewerVersion('0.1.50', '0.1.50-dev')).toBe(false);
    });

    it('should handle transition from dev to test channel', () => {
      expect(isNewerVersion('0.1.50-dev', '0.1.50-test')).toBe(true);
      expect(isNewerVersion('0.1.50-test', '0.1.50-dev')).toBe(false);
    });

    it('should handle version prefixes consistently', () => {
      expect(isNewerVersion('v0.1.52-dev', 'v0.1.53-dev')).toBe(true);
      expect(isNewerVersion('v0.1.53-dev', 'v0.1.52-dev')).toBe(false);
    });
  });

  describe('Invalid/malformed versions', () => {
    it('should handle empty strings gracefully', () => {
      expect(isNewerVersion('', '0.1.0')).toBe(true);
      expect(isNewerVersion('0.1.0', '')).toBe(false);
    });

    it('should handle versions without dots', () => {
      expect(isNewerVersion('1', '2')).toBe(true);
      expect(isNewerVersion('2', '1')).toBe(false);
    });

    it('should handle non-numeric version parts as 0', () => {
      // Split and map will convert non-numbers to NaN, which is falsy
      // The function treats missing/invalid parts as 0
      expect(isNewerVersion('0.1.x', '0.1.1')).toBe(true);
    });
  });
});

