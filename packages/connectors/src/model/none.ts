// Stand-in for the model: there is none. Callers check available() and use their templates.
import type { Model } from '../types.js';

export class NoModelError extends Error {
  constructor() {
    super('no model connector is set');
    this.name = 'NoModelError';
  }
}

export function createNoModel(): Model {
  return {
    available: () => false,
    async message() {
      throw new NoModelError();
    },
  };
}
