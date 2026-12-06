/**
 * Shared Vitest `ProvidedContext` augmentation. `vitest.setup.ts` and
 * `vitest.globalSetup.ts` both import it so the key typechecks even when
 * either file is opened on its own (the `tsconfig` includes only `src`).
 */
declare module "vitest" {
  export interface ProvidedContext {
    navoriTempRunRoot: string;
  }
}

export {};
