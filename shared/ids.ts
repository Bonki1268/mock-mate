export type Brand<T, B extends string> = T & { readonly __brand: B };
export type UserId = Brand<string, 'UserId'>;
export type DepartmentId = Brand<string, 'DepartmentId'>;
export type QuestionTypeId = Brand<string, 'QuestionTypeId'>;
