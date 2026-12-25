export interface SqlQuery {
  readonly text: string;
  readonly values: readonly unknown[];
}

export function sql(strings: TemplateStringsArray, ...values: readonly unknown[]): SqlQuery {
  const text = strings.reduce((query, part, index) => `${query}$${String(index)}${part}`);
  return { text, values };
}
