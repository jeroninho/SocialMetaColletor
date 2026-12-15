/**
 * Portuguese messages for connection states (`statusReason` from /auth/status
 * and 409 needs_reconnect) and OAuth error codes (`reason=` on the redirect to
 * /connections). The network's own (English) text never reaches the screen.
 */

/** Generic name used when the platform is unknown (e.g. unknown-platform redirect). */
export const GENERIC_NETWORK = "a rede";

const GENERIC_MESSAGE = "Algo deu errado com esta conexão. Conecte de novo para continuar.";

/**
 * @param reason one of revoked, refresh_expired, expired, scope_missing,
 *   flow_expired, not_configured, access_denied, forbidden, provider_error.
 *   Anything else gets a generic sentence.
 * @param platformName display name used in place of "Google" (default). Pass
 *   `GENERIC_NETWORK` when no platform is known.
 */
export function connectionMessage(reason: string | null | undefined, platformName = "Google"): string {
  const generic = platformName === GENERIC_NETWORK;
  const subject = generic ? "A rede" : `O ${platformName}`;
  const of = generic ? "da rede" : `do ${platformName}`;
  const to = generic ? "à rede" : `ao ${platformName}`;

  switch (reason) {
    case "revoked":
      return `${subject} encerrou o acesso desta conta. Conecte de novo para continuar.`;
    case "refresh_expired":
      return `O acesso ${to} venceu e não pôde ser renovado. Conecte de novo para continuar.`;
    case "expired":
      return `O acesso ${to} expirou. Conecte de novo para continuar.`;
    case "scope_missing":
      return `Faltam permissões na conexão com ${generic ? "a rede" : `o ${platformName}`}. Reconecte e aceite todas as permissões pedidas.`;
    case "flow_expired":
      return "O pedido de conexão expirou. Clique em Conectar para tentar de novo.";
    case "not_configured":
      return `A conexão ${of} ainda não foi configurada. Peça a um administrador para cadastrar as credenciais.`;
    case "access_denied":
      return "A conexão foi cancelada. Clique em Conectar quando quiser tentar de novo.";
    case "forbidden":
      return "Você não tem permissão para conectar redes neste workspace. Peça a um editor ou a um administrador.";
    case "provider_error":
      return `${subject} não conseguiu concluir a conexão. Aguarde um instante e tente de novo.`;
    default:
      return GENERIC_MESSAGE;
  }
}
