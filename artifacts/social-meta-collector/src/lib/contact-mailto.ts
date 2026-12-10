export const CONTACT_EMAIL = "mateusjeronimoferreira@gmail.com";

export type ContactInput = { nome: string; email: string; mensagem: string };

/**
 * Monta o `mailto:` do formulário de contato da landing. Assunto e corpo vão
 * em português e codificados com `encodeURIComponent`, então acentos, "&" e
 * quebras de linha chegam intactos ao app de e-mail; o único "&" cru é o que
 * separa `subject` de `body`.
 */
export function buildContactMailto({ nome, email, mensagem }: ContactInput): string {
  const subject = `Contato pelo site — ${nome}`;
  const body = `Nome: ${nome}\nE-mail: ${email}\n\n${mensagem}`;
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
