/** Cambios propios en la SIPL desde otra tarjeta (documentos): para no avisar «otra persona actualizó». */
let lastOwn = 0;
export const markOwnChange = () => {
  lastOwn = Date.now();
};
export const ownChangeAt = () => lastOwn;
