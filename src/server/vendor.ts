// Third-party libraries served into HTML clips.
// Proprietary GSAP has been removed from this MIT open-source distribution.

/** Why `name` cannot be used, or undefined when it can. */
export function vendorStatus(name: string): string | undefined {
  if (name === 'gsap') return 'GSAP has been removed from this MIT open-source distribution (use CSS animations, Web Animations, or ave.onSeek() hooks)';
  return `the library "${name}" is not known to this build`;
}

export function vendorVersion(_name: string): string | undefined {
  return undefined;
}

/** Absolute path of a served vendor file, or null. */
export function vendorFile(_name: string, _file: string): string | null {
  return null;
}
