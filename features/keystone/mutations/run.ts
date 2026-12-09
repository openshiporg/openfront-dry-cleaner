import { CommandError, fail, ok } from '../utils/business'

/** Every command answers `{ success, error, data }`. Only errors written for the user are shown; anything else is logged and reported as a plain failure. */
export const run = async <T>(work: () => Promise<T>) => {
  try { return ok(await work()) } catch (error) {
    if (!(error instanceof CommandError)) console.error('[dry-cleaner] command failed', error instanceof Error ? error.stack || error.message : 'unknown')
    return fail(error)
  }
}
