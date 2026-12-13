import { afterEach, describe, expect, it, vi } from 'vitest';
import { GITHUB_REPO_URL, handleGithubLinkPress, openGithubInSystemBrowser } from './GithubMark';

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

  it('opens the system browser on middle-click inside the desktop app', () => {
    const openExternal = vi.fn().mockResolvedValue(true);
    window.dh = { openExternal } as Window['dh'];
    const preventDefault = vi.fn();
    const track = vi.fn();

    handleGithubLinkPress({ type: 'auxclick', button: 1, preventDefault }, track);

    expect(track).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(openExternal).toHaveBeenCalledWith(GITHUB_REPO_URL);
  });

  it('leaves a right-click alone so the context menu still opens', () => {
    const openExternal = vi.fn().mockResolvedValue(true);
    window.dh = { openExternal } as Window['dh'];
    const preventDefault = vi.fn();
    const track = vi.fn();

    handleGithubLinkPress({ type: 'auxclick', button: 2, preventDefault }, track);

    expect(track).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('does not cancel a middle-click outside the desktop app', () => {
    const preventDefault = vi.fn();
    const track = vi.fn();

    handleGithubLinkPress({ type: 'auxclick', button: 1, preventDefault }, track);

    expect(track).toHaveBeenCalledOnce();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
