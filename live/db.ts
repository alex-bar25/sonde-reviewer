export const db = {
  query(sql: string, params: readonly unknown[] = []): Promise<unknown[]> {
    return Promise.resolve([sql, params]);
  },
};
