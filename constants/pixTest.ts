/**
 * Cobrança de pedidos usa sempre o valor real.
 * O modo de R$ 0,01 fica desligado: o valor pago precisa conferir com o total do pedido.
 * Assinatura de comerciante também cobra o valor real.
 */
export const TEST_PIX_AMOUNT_REAIS: number | null = null;

/** Modo de cobrança reduzida desligado. */
export function isPixTestMode(): boolean {
  return false;
}

/**
 * @param _opts.forceReal — mantido para quem já chama com assinatura; o valor já é o real.
 */
export function resolvePixChargeAmount(
  realTotal: number,
  _opts?: { forceReal?: boolean }
): number {
  return Math.round(Math.max(0, realTotal) * 100) / 100;
}
