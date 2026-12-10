export const CONTACT_EMAIL = "mateusjeronimoferreira@gmail.com";

/**
 * Teto do link inteiro. O Windows (ShellExecute) e o Outlook cortam ou
 * recusam um mailto: perto de 2 mil caracteres, então o formulário nunca
 * deixa o link passar disto.
 */
export const MAILTO_MAX = 2000;

/**
 * Parte do link guardada para a mensagem: nome e e-mail, por mais longos ou
 * cheios de símbolos que sejam, nunca ocupam mais que MAILTO_MAX menos isto.
 */
export const MESSAGE_RESERVE = 900;

/** Tetos de cada campo, em caracteres (o atributo maxLength). */
export const FIELD_MAX = { nome: 80, email: 120, mensagem: 1500 } as const;

export type ContactInput = { nome: string; email: string; mensagem: string };

// Uma metade de par substituto solta faria o encodeURIComponent lançar erro.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const encode = (s: string) => encodeURIComponent(s.replace(LONE_SURROGATE, "\uFFFD"));

/**
 * Monta o `mailto:` do formulário de contato da landing. Assunto e corpo vão
 * em português e codificados com `encodeURIComponent`, então acentos, "&" e
 * quebras de linha chegam intactos ao app de e-mail; o único "&" cru é o que
 * separa `subject` de `body`.
 */
export function buildContactMailto({ nome, email, mensagem }: ContactInput): string {
  const subject = `Contato pelo site — ${nome}`;
  const body = `Nome: ${nome}\nE-mail: ${email}\n\n${mensagem}`;
  return `mailto:${CONTACT_EMAIL}?subject=${encode(subject)}&body=${encode(body)}`;
}

/** Quanto o link ainda pode crescer, em caracteres já codificados. */
export function mailtoSlack(input: ContactInput): number {
  return MAILTO_MAX - buildContactMailto(input).length;
}

/**
 * Aplica uma edição a um campo sem deixar o link passar de MAILTO_MAX. Se o
 * texto novo não cabe, corta só o trecho inserido (digitado ou colado) no
 * maior pedaço que ainda cabe, sem partir um emoji ao meio. Acentos custam
 * 6 caracteres no link e "€" ou "—" custam 9, por isso o teto é medido no
 * link codificado, e não só em caracteres digitados.
 */
export function fitContactField(prev: ContactInput, key: keyof ContactInput, next: string): string {
  const fits = (v: string) => {
    const candidate = { ...prev, [key]: v };
    if (buildContactMailto(candidate).length > MAILTO_MAX) return false;
    // Nome e e-mail não podem comer o espaço guardado para a mensagem.
    return key === "mensagem" || buildContactMailto({ ...candidate, mensagem: "" }).length <= MAILTO_MAX - MESSAGE_RESERVE;
  };
  if (fits(next)) return next;
  const old = prev[key];
  let p = 0;
  while (p < old.length && p < next.length && old[p] === next[p]) p++;
  let s = 0;
  while (s < old.length - p && s < next.length - p && old[old.length - 1 - s] === next[next.length - 1 - s]) s++;
  const head = next.slice(0, p);
  const tail = next.slice(next.length - s);
  const inserted = next.slice(p, next.length - s);
  let lo = 0;
  let hi = inserted.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(head + inserted.slice(0, mid) + tail)) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0 && /[\uD800-\uDBFF]/.test(inserted[lo - 1]!)) lo--;
  const out = head + inserted.slice(0, lo) + tail;
  return fits(out) ? out : old;
}
