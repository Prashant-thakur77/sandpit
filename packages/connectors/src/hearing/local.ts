// Stand-in for hearing: typing only. Nothing is heard and nothing is spoken.
import type { Hearing } from '../types.js';

export function createLocalHearing(): Hearing {
  return {
    async listen() {
      return null;
    },
    async speak() {
      return null;
    },
  };
}
