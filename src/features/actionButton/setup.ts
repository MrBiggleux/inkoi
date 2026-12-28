/** Bouton tout juste inséré par « / Bouton » : sa vue ouvre le réglage, une seule fois. */
let armed = false;
export const armSetup = () => {
  armed = true;
};
export const setupArmed = () => armed;
export const disarmSetup = () => {
  armed = false;
};
