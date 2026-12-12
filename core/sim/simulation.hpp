#pragma once

// Simulation class declaration: run state, stage interface and helpers.

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <string>
#include "../json_lite.hpp"
#include "../mavlink_v2.hpp"
#include "airframe.hpp"
#include "fixed_wing.hpp"
#include "math.hpp"
#include "types.hpp"

namespace aeroverify::sim {

// Simulation run: the former 1,260-line runSimulation() split into ordered stages. State that lives
// across steps and the per-step quantities shared between stages are members; each stage is defined
// in its own sim_*.hpp file. Arithmetic is unchanged, so results are bit-identical to the monolith.
class Simulation {
 public:
  explicit Simulation(const ScenarioConfig& config);
  SimulationReport run();

 private:
  // Stages, called in this order every step
  void updateEnvironment(double t);
  void updatePowerAndFailsafes(double t);
  void updateEstimator(double t);
  void updateFlightMode(double t);
  void updateControl(double t);
  void integrateDynamics(double t);
  // Fixed-wing variants (core/sim/sim_fixed_wing.hpp)
  void updateControlFixedWing(double t);
  void integrateFixedWing(double t);
  void emitTelemetry(int step, double t);
  bool checkTermination(double t);
  void finalizeMetrics();

  // Event / MAVLink helpers
  void pushEvent(double tS, const std::string& sev, const std::string& code, const std::string& msg);
  void pushMissionFrame(double tS, const mavlink::EncodedFrame& rawFrame);
  void emitMissionItem(double tS, size_t wpIndex);

  const ScenarioConfig cfg;
  const std::chrono::steady_clock::time_point wallStart;
  SimulationReport report;
  State6Dof st;
  Rng rng;
  uint8_t mavSeq = 0;

  // ---- airframe constants & run geometry
  AirframeSpec af{};
  double mass{};
  double massRatio{};
  double Ixx{};
  double Iyy{};
  double Izz{};
  double armEff{};
  double tauMotor{};
  double kDragXy{};
  double kDragLinXy{};
  double kDragZ{};
  double maxMotorThrustNom{};
  double vNom{};
  double brownoutV{};
  double torqueYawMax{};
  double effectiveCapacityMah{};
  double hoverThrottle{};
  double dt{};
  int totalSteps{};
  int logStride{};
  int mavStride{};

  // ---- persistent state (estimator, controllers, battery, latches, mission, metrics accumulators)
  double estN{}, estE{}, estD{};
  double estVn{}, estVe{}, estVd{};
  double errN{}, errE{}, errD{}, errVn{}, errVe{}, errVd{};
  double ekfPosVar{};
  double ekfVelVar{};
  double intP{}, intQ{}, intR{}, intVz{};
  double prevP{}, prevQ{}, prevR{};
  double dpFilt{}, dqFilt{}, drFilt{};
  double rollCmdFilt{}, pitchCmdFilt{};
  double trajN{}, trajE{};
  double trajVn{}, trajVe{};
  double trajAn{}, trajAe{};
  double intVn{}, intVe{};
  double turbN{}, turbE{}, turbD{};
  double soc{};
  double batteryV{};
  double currentA{};
  bool gustLogged{};
  bool gpsLostLogged{};
  bool gpsRecoveredLogged{};
  bool satWarnLogged{};
  bool ekfWarnLogged{};
  bool motorFaultLogged{};
  bool baroFaultLogged{};
  bool compassFaultLogged{};
  bool batteryFsTriggered{};
  bool gpsFsTriggered{};
  double deadReckonS{};
  bool ekfFsTriggered{};
  double ekfFsStartS{};
  bool landed{};
  bool crashed{};
  bool brownout{};
  double baroBiasM{};
  double stepMaxRollDeg{};
  double lastOutsideSettlingS{};
  double rmsAttErrSqSum{};
  double oscAccSqSum{};
  int oscSamples{};
  size_t activeWpIdx{};
  double wpHoldTimer{};
  int wpReachedCount{};
  double altSetpointSlew{};
  bool inFenceBreach{};
  bool inNfzBreach{};
  bool fenceBreachLogged{};
  bool nfzBreachLogged{};
  bool nfzAvoidLogged{};

  // ---- fixed-wing model (airframe fixed_wing)
  bool fixedWing{};
  FixedWingParams fwp{};
  FixedWingState fws{};
  FixedWingInputs fwIn{};
  bool wpCaptured{};
  int fwDetourLeg{-2};
  bool fwDetourActive{};
  double fwDetourN{};
  double fwDetourE{};

  // ---- per-step quantities shared between stages
  double windN{};
  double windE{};
  double windD{};
  double windSpeed{};
  bool motorFaultNow{};
  std::array<double, 4> motorEff{};
  bool compassInterferenceNow{};
  bool gpsLost{};
  int gpsFix{};
  int satellites{};
  double cPhi{};
  double cTh{};
  double wingLiftN{};
  double thrustDerate{};
  double ekfDriftM{};
  std::string flightMode{};
  double cmdTargetN{};
  double cmdTargetE{};
  double cmdTargetAlt{};
  double activeMaxTiltDeg{};
  double activeMaxSpeed{};
  bool openLoopAttitudeHold{};
  double landDescentMps{};
  bool geofenceMitigationActive{};
  double yawCmdRad{};
  double estYaw{};
  double cEstPsi{};
  double sEstPsi{};
  double rollCmdRad{};
  double pitchCmdRad{};
  double rollRateFf{};
  double pitchRateFf{};
  bool inStepWindow{};
  double dpRaw{};
  double dqRaw{};
  std::array<double, 4> motorCmd{};
  double maxMotorCmdPct{};
};

}  // namespace aeroverify::sim
