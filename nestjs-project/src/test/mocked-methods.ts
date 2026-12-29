/** `jest.Mocked` whose methods can be passed to `expect` without `unbound-method` errors. */
export type MockedMethods<T> = { [K in keyof T]: jest.Mocked<T>[K] };
