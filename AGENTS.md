# Repository Guidelines

This workspace is empty apart from this guide. The following recommendations are starting points for the QR code file transfer project. Update them as the implementation takes shape.

## Project Structure

When adding the first implementation, use the chosen language’s standard project layout. If the tooling leaves the layout open, place application code in `src/`, automated tests in `tests/`, and small sample files in `tests/fixtures/`. Keep file splitting and reassembly independent of camera and display code so tests can exercise transfers without hardware.

## Build, Test, and Development Commands

No build system, dependency manifest, or test runner is configured. When introducing tooling, document the required runtime version and exact commands for installing dependencies, running locally, building, and testing in `README.md`. Verify the commands from a clean checkout and add them here.

## Coding Style and Naming

Use the language’s standard formatter and commit any project-specific settings. Until a formatter is configured, use spaces consistently and follow the language’s customary indentation. Include units in names where ambiguity matters, such as `chunk_size_bytes`.

## Testing Guidelines

No coverage threshold is defined. Follow the selected test runner’s file discovery conventions and name tests after observable behavior. Start with a round-trip test that compares the reconstructed file byte for byte with the input. Cover empty files, missing chunks, duplicate chunks, and out-of-order scans. Use synthetic fixtures without personal data.

## Commits and Pull Requests

There is no Git history to establish a commit convention. Use short, imperative subjects such as `Reject duplicate chunks during reassembly`. In each pull request, explain the change, link relevant issues, and list verification steps and results. Include screenshots for visible changes and device details for camera-dependent fixes.
