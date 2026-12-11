#pragma once

// Shared constants, small math helpers, deterministic RNG and the LiPo open-circuit curve.

#include <cmath>
#include <cstdint>

namespace aeroverify::sim {

constexpr double kPi = 3.14159265358979323846;
constexpr double kDegToRad = kPi / 180.0;
constexpr double kRadToDeg = 180.0 / kPi;
constexpr double kGravity = 9.80665;

inline double clampVal(double v, double lo, double hi) {
  return std::max(lo, std::min(hi, v));
}

inline double wrapPi(double a) {
  while (a > kPi) a -= 2.0 * kPi;
  while (a < -kPi) a += 2.0 * kPi;
  return a;
}

// Deterministic xorshift64* PRNG for reproducible turbulence & sensor noise
class Rng {
 public:
  explicit Rng(uint64_t seed) : state_(seed == 0 ? 0x9E3779B97F4A7C15ULL : seed) {}

  double uniform() {
    uint64_t x = state_;
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    state_ = x;
    return static_cast<double>((x * 2685821657736338717ULL) >> 11) * (1.0 / 9007199254740992.0);
  }

  double normal() {
    double u1 = std::max(1e-12, uniform());
    double u2 = uniform();
    return std::sqrt(-2.0 * std::log(u1)) * std::cos(2.0 * kPi * u2);
  }

 private:
  uint64_t state_;
};

inline double lipoCellVoc(double soc) {
  const double s = clampVal(soc, 0.0, 1.0);
  // Piecewise smooth LiPo discharge knee curve
  return 3.32 + 0.56 * s + 0.32 * s * s - 0.26 * std::exp(-18.0 * s);
}

}  // namespace aeroverify::sim
