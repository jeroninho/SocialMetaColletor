/**
 * A escala de display da landing (no máximo cinco tamanhos por página: 16,
 * 20, 32 e estes dois). O nome do rodapé ocupa a largura toda usando um
 * destes dois tamanhos, nunca um sexto. "SocialMetaCollector" em Schibsted
 * Grotesk 800 com tracking -0.05em mede 9.38em, então 100vw menos as margens,
 * dividido por 9.4, é o maior tamanho em que ele cabe numa linha.
 */

/** Títulos de seção (h2). No celular, encolhe só o necessário para o nome do rodapé caber. */
export const H2_SIZE = "text-[length:min(64px,max(min(38px,calc((100vw_-_40px)/9.4)),5vw))]";

/** O tamanho maior a partir de md (h1 do hero e nome do rodapé): o nome cabe com as margens de 32px. */
export const DISPLAY_MD = "md:text-[length:min(172px,calc((100vw_-_64px)/9.4))]";
