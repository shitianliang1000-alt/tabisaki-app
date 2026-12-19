cmake_minimum_required(VERSION 3.16)
project(tabisaki C)

# 旅さき（C 版）
#   パソコン:  cmake -S app-c -B build && cmake --build build && ./build/tabisaki
#   iPhone:   sh app-c/ios/build.sh        （macOS と Xcode）
#   Android:  sh app-c/android/build.sh    （Android SDK と NDK）
#
# SDL3 は次のどちらかで見つけます。
#   - -DSDL3_SOURCE_DIR=<SDL3 のソース>（iPhone・Android はこちら。tools/fetch_deps.sh が置く）
#   - インストール済みの SDL3（find_package）

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

option(TABISAKI_SHOTS "試験用の自動操作と画面の撮影を入れる" OFF)

set(DEPS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/deps")
if(NOT SDL3_SOURCE_DIR)
  if(NOT ANDROID AND NOT CMAKE_SYSTEM_NAME STREQUAL "iOS")
    find_package(SDL3 CONFIG QUIET)
  endif()
  if(NOT SDL3_FOUND AND EXISTS "${DEPS_DIR}/SDL3/CMakeLists.txt")
    set(SDL3_SOURCE_DIR "${DEPS_DIR}/SDL3")
  endif()
endif()

if(SDL3_SOURCE_DIR)
  set(SDL_SHARED OFF CACHE BOOL "" FORCE)
  set(SDL_STATIC ON CACHE BOOL "" FORCE)
  set(SDL_TEST_LIBRARY OFF CACHE BOOL "" FORCE)
  set(SDL_AUDIO OFF CACHE BOOL "" FORCE)
  add_subdirectory("${SDL3_SOURCE_DIR}" "${CMAKE_BINARY_DIR}/SDL3" EXCLUDE_FROM_ALL)
elseif(NOT SDL3_FOUND)
  find_package(SDL3 REQUIRED CONFIG)
endif()

set(SOURCES
  src/app.c
  src/ui.c
  src/text.c
  src/engine.c
  src/data_gen.c
)

set(FONTS
  "${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts/NotoSansJP-Regular.ttf"
  "${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts/NotoSansJP-Bold.ttf"
)
foreach(f ${FONTS})
  if(NOT EXISTS "${f}")
    message(FATAL_ERROR "書体がありません: ${f}\n先に sh app-c/tools/fetch_deps.sh を走らせてください。")
  endif()
endforeach()

if(ANDROID)
  # SDL の Java（SDLActivity）が libmain.so を読み込みます
  add_library(main SHARED ${SOURCES})
  # SDL3 の Android 版は C++ の部品（hidapi）を含むので、C++ の標準ライブラリとつなぐ
  enable_language(CXX)
  set_target_properties(main PROPERTIES LINKER_LANGUAGE CXX)
  set(APP main)
elseif(APPLE AND CMAKE_SYSTEM_NAME STREQUAL "iOS")
  set(IOS_RESOURCES ios/LaunchScreen.storyboard ios/Assets.xcassets)
  add_executable(tabisaki MACOSX_BUNDLE ${SOURCES} ${FONTS} ${IOS_RESOURCES})
  # 書体は .app の中の fonts/ に（iOS の .app は平らなので Resources が一番上になります）
  set_source_files_properties(${FONTS} PROPERTIES MACOSX_PACKAGE_LOCATION "Resources/fonts")
  set_target_properties(tabisaki PROPERTIES
    RESOURCE "${IOS_RESOURCES}"
    MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/ios/Info.plist"
    XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "jp.tabisaki.app.c"
    XCODE_ATTRIBUTE_TARGETED_DEVICE_FAMILY "1,2"
    XCODE_ATTRIBUTE_IPHONEOS_DEPLOYMENT_TARGET "15.0"
    XCODE_ATTRIBUTE_ASSETCATALOG_COMPILER_APPICON_NAME "AppIcon"
    XCODE_ATTRIBUTE_CODE_SIGN_STYLE "Automatic"
    XCODE_ATTRIBUTE_DEVELOPMENT_TEAM "${TABISAKI_TEAM_ID}")
  set(APP tabisaki)
else()
  add_executable(tabisaki ${SOURCES})
  # 実行ファイルの横に fonts/ を置く
  add_custom_command(TARGET tabisaki POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:tabisaki>/fonts"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different ${FONTS} "$<TARGET_FILE_DIR:tabisaki>/fonts/")
  set(APP tabisaki)
endif()

target_include_directories(${APP} PRIVATE src)
target_link_libraries(${APP} PRIVATE SDL3::SDL3)
if(NOT MSVC)
  target_compile_options(${APP} PRIVATE -Wall -Wextra -Wno-unused-function)
  target_link_libraries(${APP} PRIVATE m)
endif()
if(TABISAKI_SHOTS)
  target_compile_definitions(${APP} PRIVATE TABISAKI_SHOTS=1)
endif()

# 行き先を選ぶ仕組みの試験（画面なし）
if(NOT ANDROID AND NOT CMAKE_SYSTEM_NAME STREQUAL "iOS")
  add_executable(engine_test tests/engine_test.c src/engine.c src/data_gen.c)
  target_include_directories(engine_test PRIVATE src)
  if(NOT MSVC)
    target_link_libraries(engine_test PRIVATE m)
  endif()
  enable_testing()
  add_test(NAME engine COMMAND engine_test)
endif()
