cmake_minimum_required(VERSION 3.20)
project(LARP VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

list(APPEND CMAKE_MODULE_PATH "${CMAKE_SOURCE_DIR}/cmake")

include(CompilerFlags)
include(Dependencies)

add_subdirectory(src)
add_subdirectory(tests)
add_subdirectory(benchmarks)
