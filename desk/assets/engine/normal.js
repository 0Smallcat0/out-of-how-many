// Standard normal distribution with CPython's erfc form and Wichura AS241 inverse.
function polynomial(x, coefficients) {
  return coefficients.reduce((value, coefficient) => value * x + coefficient);
}

// Double-precision erfc, from fdlibm's piecewise rational approximation.
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
// Developed at SunPro, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this software is freely
// granted, provided that this notice is preserved.
const ERX = 0.845062911510467529297;
const SMALL_NUM = [-2.37630166566501626084e-5, -5.77027029648944159157e-3,
  -2.84817495755985104766e-2, -3.25042107247001499370e-1, 1.28379167095512558561e-1];
const SMALL_DEN = [-3.96022827877536812320e-6, 1.32494738004321644526e-4,
  5.08130628187576562776e-3, 6.50222499887672944485e-2, 3.97917223959155352819e-1, 1];
const NEAR_ONE_NUM = [-2.16637559486879084300e-3, 3.54783043256182359371e-2,
  -1.10894694282396677476e-1, 3.18346619901161753674e-1, -3.72207876035701323847e-1,
  4.14856118683748331666e-1, -2.36211856075265944077e-3];
const NEAR_ONE_DEN = [1.19844998467991074170e-2, 1.36370839120290507362e-2,
  1.26171219808761642112e-1, 7.18286544141962662868e-2, 5.40397917702171048937e-1,
  1.06420880400844228286e-1, 1];
const TAIL_NUM = [-9.81432934416914548592e0, -8.12874355063065934246e1,
  -1.84605092906711035994e2, -1.62396669462573470355e2, -6.23753324503260060396e1,
  -1.05586262253232909814e1, -6.93858572707181764372e-1, -9.86494403484714822705e-3];
const TAIL_DEN = [-6.04244152148580987438e-2, 6.57024977031928170135e0,
  1.08635005541779435134e2, 4.29008140027567833386e2, 6.45387271733267880336e2,
  4.34565877475229228821e2, 1.37657754143519042600e2, 1.96512716674392571292e1, 1];
const FAR_NUM = [-4.83519191608651397019e2, -1.02509513161107724954e3,
  -6.37566443368389627722e2, -1.60636384855821916062e2, -1.77579549177547519889e1,
  -7.99283237680523006574e-1, -9.86494292470009928597e-3];
const FAR_DEN = [-2.24409524465858183362e1, 4.74528541206955367215e2,
  2.55305040643316442583e3, 3.19985821950859553908e3, 1.53672958608443695994e3,
  3.25792512996573918826e2, 3.03380607434824582924e1, 1];
const bits = new DataView(new ArrayBuffer(8));

function erfc(x) {
  const magnitude = Math.abs(x);
  if (magnitude < 0.84375) {
    if (magnitude < 2 ** -56) return 1 - x;
    const z = x * x;
    const ratio = polynomial(z, SMALL_NUM) / polynomial(z, SMALL_DEN);
    if (x < 0.25) return 1 - (x + x * ratio);
    return 0.5 - (x * ratio + (x - 0.5));
  }
  if (magnitude < 1.25) {
    const z = magnitude - 1;
    const ratio = polynomial(z, NEAR_ONE_NUM) / polynomial(z, NEAR_ONE_DEN);
    return x >= 0 ? (1 - ERX) - ratio : 1 + (ERX + ratio);
  }
  if (magnitude >= 28 || x <= -6) return x > 0 ? 0 : 2;
  const z = 1 / (magnitude * magnitude);
  const ratio = magnitude < 1 / 0.35
    ? polynomial(z, TAIL_NUM) / polynomial(z, TAIL_DEN)
    : polynomial(z, FAR_NUM) / polynomial(z, FAR_DEN);
  bits.setFloat64(0, magnitude);
  bits.setUint32(4, 0);
  const truncated = bits.getFloat64(0);
  const tail = Math.exp(-truncated * truncated - 0.5625)
    * Math.exp((truncated - magnitude) * (truncated + magnitude) + ratio) / magnitude;
  return x > 0 ? tail : 2 - tail;
}

export function normalCdf(x) {
  return 0.5 * erfc(-x / Math.SQRT2);
}

const CENTRAL_NUM = [2.5090809287301226727e3, 3.3430575583588128105e4,
  6.7265770927008700853e4, 4.5921953931549871457e4, 1.3731693765509461125e4,
  1.9715909503065514427e3, 1.3314166789178437745e2, 3.3871328727963666080];
const CENTRAL_DEN = [5.2264952788528545610e3, 2.8729085735721942674e4,
  3.9307895800092710610e4, 2.1213794301586595867e4, 5.3941960214247511077e3,
  6.8718700749205790830e2, 4.2313330701600911252e1, 1];
const INNER_NUM = [7.74545014278341407640e-4, 2.27238449892691845833e-2,
  2.41780725177450611770e-1, 1.27045825245236838258, 3.64784832476320460504,
  5.76949722146069140550, 4.63033784615654529590, 1.42343711074968357734];
const INNER_DEN = [1.05075007164441684324e-9, 5.47593808499534494600e-4,
  1.51986665636164571966e-2, 1.48103976427480074590e-1, 6.89767334985100004550e-1,
  1.67638483018380384940, 2.05319162663775882187, 1];
const OUTER_NUM = [2.01033439929228813265e-7, 2.71155556874348757815e-5,
  1.24266094738807843860e-3, 2.65321895265761230930e-2, 2.96560571828504891230e-1,
  1.78482653991729133580, 5.46378491116411436990, 6.65790464350110377720];
const OUTER_DEN = [2.04426310338993978564e-15, 1.42151175831644588870e-7,
  1.84631831751005468180e-5, 7.86869131145613259100e-4, 1.48753612908506148525e-2,
  1.36929880922735805310e-1, 5.99832206555887937690e-1, 1];

export function normalInvCdf(p) {
  if (!(p > 0 && p < 1)) throw new RangeError("p must be in the range 0.0 < p < 1.0");
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return (polynomial(r, CENTRAL_NUM) * q) / polynomial(r, CENTRAL_DEN);
  }
  const r = Math.sqrt(-Math.log(q <= 0 ? p : 1 - p));
  const quantile = r <= 5
    ? polynomial(r - 1.6, INNER_NUM) / polynomial(r - 1.6, INNER_DEN)
    : polynomial(r - 5, OUTER_NUM) / polynomial(r - 5, OUTER_DEN);
  return q < 0 ? -quantile : quantile;
}
