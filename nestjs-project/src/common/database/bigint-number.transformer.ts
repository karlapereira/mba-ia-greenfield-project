import type { ValueTransformer } from 'typeorm';

/**
 * PostgreSQL returns `bigint` as a string. File sizes and bit rates are far
 * below `Number.MAX_SAFE_INTEGER`, so they are exposed as numbers.
 */
export const bigintNumberTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
