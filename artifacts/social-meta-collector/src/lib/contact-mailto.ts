export const CONTACT_EMAIL = "mateusjeronimoferreira@gmail.com";

/**
 * Teto do link inteiro. O Windows (ShellExecute) e o Outlook cortam ou
 * recusam um mailto: perto de 2 mil caracteres, então o formulário nunca
 * deixa o link passar disto.
 */
export const MAILTO_MAX = 2000;

/**
 * O link se divide em duas partes que nunca disputam espaço:
 * - nome e e-mail podem ocupar até NAME_EMAIL_RESERVE caracteres codificados
 *   (o nome conta duas vezes, no assunto e no corpo). Cabe com folga um nome
 *   longo com acentos e um e-mail longo; nome de 80 letras e e-mail de 120
 *   somam cerca de 330;
 * - a mensagem fica com o resto: MAILTO_MAX menos a reserva e o texto fixo.
 * Como a codificação é caractere a caractere, o tamanho do link é a soma das
 * partes, e respeitar as duas garante o total. Escrever a mensagem primeiro
 * nunca impede de preencher nome e e-mail depois, e vice-versa.
 */
export const NAME_EMAIL_RESERVE = 400;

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

const EMPTY: ContactInput = { nome: "", email: "", mensagem: "" };
const baseLength = () => buildContactMailto(EMPTY).length;

/** Quanto a mensagem ainda pode crescer, em caracteres já codificados. */
export function messageRoom(input: ContactInput): number {
  const used = buildContactMailto({ ...EMPTY, mensagem: input.mensagem }).length;
  return MAILTO_MAX - NAME_EMAIL_RESERVE - used;
}

/** Quanto nome e e-mail ocupam no link, em caracteres codificados. */
function nameEmailCost(input: ContactInput): number {
  return buildContactMailto({ ...input, mensagem: "" }).length - baseLength();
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
    const partOk = key === "mensagem" ? messageRoom(candidate) >= 0 : nameEmailCost(candidate) <= NAME_EMAIL_RESERVE;
    return partOk && buildContactMailto(candidate).length <= MAILTO_MAX;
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
