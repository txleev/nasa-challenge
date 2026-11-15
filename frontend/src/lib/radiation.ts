/**
 * Galactic cosmic ray (GCR) dose on the surface.
 * Baseline: Curiosity RAD, Gale crater — 0.64 mSv/day dose equivalent (0.21 mGy/day absorbed),
 * Hassler et al. 2014, Science 343, 1244797. Marked unverified, like config/environment_baseline.json.
 *
 * First-order terrain shielding: GCR arrives from the whole sky, so terrain that hides part
 * of the sky (cliffs, crater walls) lowers the dose roughly in proportion to the sky-view factor.
 * Solar particle events are not modelled; DONKI space weather drives the go / no-go decision.
 */
export const GCR_MSV_PER_DAY = 0.64
export const GCR_SOURCE = 'Curiosity RAD, Hassler et al. 2014 (unverified)'

export const doseRateUsvPerHour = (skyView: number) => ((GCR_MSV_PER_DAY * 1000) / 24) * skyView
