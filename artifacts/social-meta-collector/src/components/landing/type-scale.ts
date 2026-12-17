/**
 * A escala de display da landing (no máximo cinco tamanhos por página: 16,
 * 20, 32 e estes dois). O nome do rodapé ocupa a largura toda usando um
 * destes dois tamanhos, nunca um sexto. "SocialMetaCollector" em Schibsted
 * Grotesk 800 com tracking -0.05em mede 9.38em, então a largura útil do
 * contêiner dividida por 9.4 é o maior tamanho em que ele cabe numa linha.
 *
 * A largura útil vem de `cqw`: cada seção da landing tem o mesmo contêiner
 * (`@container mx-auto max-w-[1440px] px-5 md:px-8`), então 100cqw é a mesma
 * medida em todas elas. Ela já desconta as margens, para de crescer em 1440px
 * e não inclui a barra de rolagem (que o `vw` inclui no Windows).
 */

/** Títulos de seção (h2). No celular, encolhe só o necessário para o nome do rodapé caber. */
export const H2_SIZE = "text-[length:min(64px,max(min(38px,calc(100cqw/9.4)),5vw))]";

/** O tamanho maior a partir de md (h1 do hero e nome do rodapé). */
export const DISPLAY_MD = "md:text-[length:min(172px,calc(100cqw/9.4))]";
