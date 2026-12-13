import { afterEach, describe, expect, it, vi } from 'vitest';
import { GITHUB_REPO_URL, openGithubInSystemBrowser } from './GithubMark';

describe('openGithubInSystemBrowser', () => {
  afterEach(() => {
    delete window.dh;
  });

  it('leaves the click to the browser outside the desktop app', () => {
    const preventDefault = vi.fn();
    openGithubInSystemBrowser({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('opens the repo in the system browser inside the desktop app', () => {
    const openExternal = vi.fn().mockResolvedValue(true);
    window.dh = { openExternal } as Window['dh'];
    const preventDefault = vi.fn();

    openGithubInSystemBrowser({ preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(openExternal).toHaveBeenCalledWith(GITHUB_REPO_URL);
  });
});
