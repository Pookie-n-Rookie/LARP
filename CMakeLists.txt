cmake_minimum_required(VERSION 3.20)
project(LARP VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

list(APPEND CMAKE_MODULE_PATH "${CMAKE_SOURCE_DIR}/cmake")

include(CompilerFlags)
include(Dependencies)

# Layer subdirectories — uncomment as implementations are added
# add_subdirectory(proxy)
# add_subdirectory(routing)
# add_subdirectory(telemetry)
# add_subdirectory(prediction)
# add_subdirectory(bandit)
# add_subdirectory(common)

add_subdirectory(tests)
add_subdirectory(benchmarks)
