# POSIX Makefile for the C++20 SITL kernel.
# Cross-platform alternative (incl. Windows): `npm run build:core` → scripts/build-core.mjs
CXX ?= g++
CXXFLAGS := -O3 -std=c++20 -Wall -Wextra -Wpedantic
BIN_DIR := bin
HEADERS := physics_engine.hpp mavlink_v2.hpp json_lite.hpp

.PHONY: all clean test

all: $(BIN_DIR)/sitl_kernel $(BIN_DIR)/sitl_kernel_test

$(BIN_DIR):
	mkdir -p $(BIN_DIR)

$(BIN_DIR)/sitl_kernel: main.cpp $(HEADERS) | $(BIN_DIR)
	$(CXX) $(CXXFLAGS) -o $@ main.cpp

$(BIN_DIR)/sitl_kernel_test: test_kernel.cpp $(HEADERS) | $(BIN_DIR)
	$(CXX) $(CXXFLAGS) -o $@ test_kernel.cpp

# `test` also builds the runtime kernel so downstream Python/MCP suites never
# hit a missing core/bin/sitl_kernel on a fresh checkout.
test: all
	./$(BIN_DIR)/sitl_kernel_test

clean:
	rm -rf $(BIN_DIR)
