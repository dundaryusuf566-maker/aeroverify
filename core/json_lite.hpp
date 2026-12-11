#pragma once

#include <cmath>
#include <limits>
#include <cctype>
#include <iomanip>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace aeroverify::json {

inline std::string escape(const std::string& s) {
  std::ostringstream oss;
  for (unsigned char c : s) {
    switch (c) {
      case '"': oss << "\\\""; break;
      case '\\': oss << "\\\\"; break;
      case '\b': oss << "\\b"; break;
      case '\f': oss << "\\f"; break;
      case '\n': oss << "\\n"; break;
      case '\r': oss << "\\r"; break;
      case '\t': oss << "\\t"; break;
      default:
        if (c < 0x20) {
          oss << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(c);
        } else {
          oss << static_cast<char>(c);
        }
    }
  }
  return oss.str();
}

inline std::string fmtNum(double v, int precision = 4) {
  if (!std::isfinite(v)) return "0";
  if (std::fabs(v) < 1e-12) v = 0.0;
  std::ostringstream oss;
  oss << std::fixed << std::setprecision(precision) << v;
  std::string out = oss.str();
  // Trim trailing zeros for cleaner JSON
  if (out.find('.') != std::string::npos) {
    while (!out.empty() && out.back() == '0') out.pop_back();
    if (!out.empty() && out.back() == '.') out.pop_back();
  }
  if (out == "-0") out = "0";
  return out;
}

// Lightweight flat/nested key-value JSON reader for scenario & PID inputs.
struct Value {
  enum class Type { Null, Bool, Number, String, Object, Array } type = Type::Null;
  bool boolVal = false;
  double numVal = 0.0;
  std::string strVal;
  std::map<std::string, Value> objVal;
  std::vector<Value> arrVal;

  bool has(const std::string& key) const {
    return type == Type::Object && objVal.find(key) != objVal.end();
  }

  const Value& get(const std::string& key) const {
    static const Value kNull;
    if (type != Type::Object) return kNull;
    auto it = objVal.find(key);
    return it == objVal.end() ? kNull : it->second;
  }

  double asDouble(double fallback) const {
    if (type == Type::Number && std::isfinite(numVal)) return numVal;
    return fallback;
  }

  int asInt(int fallback) const {
    if (type == Type::Number && std::isfinite(numVal)) {
      // Clamp before rounding: llround() on out-of-range values is unspecified behaviour.
      constexpr double kMin = static_cast<double>(std::numeric_limits<int>::min());
      constexpr double kMax = static_cast<double>(std::numeric_limits<int>::max());
      const double bounded = numVal < kMin ? kMin : (numVal > kMax ? kMax : numVal);
      return static_cast<int>(std::llround(bounded));
    }
    return fallback;
  }

  bool asBool(bool fallback) const {
    if (type == Type::Bool) return boolVal;
    return fallback;
  }

  std::string asString(const std::string& fallback) const {
    if (type == Type::String) return strVal;
    return fallback;
  }
};

class Parser {
 public:
  explicit Parser(const std::string& input) : s_(input), pos_(0) {}

  Value parse() {
    skipWs();
    if (pos_ >= s_.size()) return Value{};
    return parseValue(0);
  }

 private:
  const std::string& s_;
  size_t pos_;

  void skipWs() {
    while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) {
      ++pos_;
    }
  }

  Value parseValue(int depth) {
    if (depth > 32) return Value{};
    skipWs();
    if (pos_ >= s_.size()) return Value{};
    char c = s_[pos_];
    if (c == '{') return parseObject(depth + 1);
    if (c == '[') return parseArray(depth + 1);
    if (c == '"') return parseStringValue();
    if (c == 't' && s_.compare(pos_, 4, "true") == 0) {
      pos_ += 4;
      Value v;
      v.type = Value::Type::Bool;
      v.boolVal = true;
      return v;
    }
    if (c == 'f' && s_.compare(pos_, 5, "false") == 0) {
      pos_ += 5;
      Value v;
      v.type = Value::Type::Bool;
      v.boolVal = false;
      return v;
    }
    if (c == 'n' && s_.compare(pos_, 4, "null") == 0) {
      pos_ += 4;
      return Value{};
    }
    if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) {
      return parseNumber();
    }
    return Value{};
  }

  std::string parseStringRaw() {
    if (pos_ >= s_.size() || s_[pos_] != '"') return "";
    ++pos_;
    std::string out;
    while (pos_ < s_.size()) {
      char c = s_[pos_++];
      if (c == '"') break;
      if (c == '\\' && pos_ < s_.size()) {
        char e = s_[pos_++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          default: out.push_back(e); break;
        }
      } else {
        out.push_back(c);
      }
    }
    return out;
  }

  Value parseStringValue() {
    Value v;
    v.type = Value::Type::String;
    v.strVal = parseStringRaw();
    return v;
  }

  Value parseNumber() {
    size_t start = pos_;
    if (pos_ < s_.size() && s_[pos_] == '-') ++pos_;
    while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    if (pos_ < s_.size() && s_[pos_] == '.') {
      ++pos_;
      while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    }
    if (pos_ < s_.size() && (s_[pos_] == 'e' || s_[pos_] == 'E')) {
      ++pos_;
      if (pos_ < s_.size() && (s_[pos_] == '+' || s_[pos_] == '-')) ++pos_;
      while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    }
    Value v;
    v.type = Value::Type::Number;
    try {
      v.numVal = std::stod(s_.substr(start, pos_ - start));
    } catch (...) {
      v.numVal = 0.0;
    }
    return v;
  }

  Value parseObject(int depth) {
    Value v;
    v.type = Value::Type::Object;
    ++pos_;  // skip '{'
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == '}') {
      ++pos_;
      return v;
    }
    while (pos_ < s_.size()) {
      skipWs();
      if (pos_ >= s_.size() || s_[pos_] != '"') break;
      std::string key = parseStringRaw();
      skipWs();
      if (pos_ < s_.size() && s_[pos_] == ':') ++pos_;
      v.objVal[key] = parseValue(depth);
      skipWs();
      if (pos_ < s_.size() && s_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (pos_ < s_.size() && s_[pos_] == '}') {
        ++pos_;
        break;
      }
      break;
    }
    return v;
  }

  Value parseArray(int depth) {
    Value v;
    v.type = Value::Type::Array;
    ++pos_;  // skip '['
    skipWs();
    if (pos_ < s_.size() && s_[pos_] == ']') {
      ++pos_;
      return v;
    }
    while (pos_ < s_.size()) {
      v.arrVal.push_back(parseValue(depth));
      skipWs();
      if (pos_ < s_.size() && s_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (pos_ < s_.size() && s_[pos_] == ']') {
        ++pos_;
        break;
      }
      break;
    }
    return v;
  }
};

inline Value parse(const std::string& input) {
  Parser p(input);
  return p.parse();
}

}  // namespace aeroverify::json
