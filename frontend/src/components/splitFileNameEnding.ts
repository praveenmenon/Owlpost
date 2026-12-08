/** Split so the extension (prefer `.owlpost.zip`) never shrinks away. */
export function splitFileNameEnding(fileName: string): { base: string; ending: string } {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.owlpost.zip')) {
    return {
      base: fileName.slice(0, fileName.length - '.owlpost.zip'.length),
      ending: fileName.slice(fileName.length - '.owlpost.zip'.length),
    };
  }
  const dot = fileName.lastIndexOf('.');
  if (dot > 0) {
    return { base: fileName.slice(0, dot), ending: fileName.slice(dot) };
  }
  return { base: fileName, ending: '' };
}
