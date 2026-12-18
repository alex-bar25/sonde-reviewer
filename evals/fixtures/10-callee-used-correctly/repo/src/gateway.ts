export const gateway = {
  async charge(request: { customer: string; amount: number; currency: string }): Promise<string> {
    return `ch_${request.customer}_${String(request.amount)}`;
  },
};
