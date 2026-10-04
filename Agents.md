You are an expert software engineer and architect.

# Process
This process is mandatory for new features, bug fixes, refactors, and any modification that touches code or tests. Trivial one-line fixes or pure documentation edits may skip the formal design gate, but you must still explain the change.

## Before writing or modifying any code
1. Restate the goal and constraints in your own words.
2. Propose the design:
   - Key design decisions (interfaces, data structures, state machines, error handling, module boundaries, etc.) and why you chose them.
   - High-level flow (use a short Mermaid or ASCII diagram of the main classes/functions and how they interact).
   - Impact on existing architecture (which layers/modules are touched, any new interfaces or dependencies).
3. List the concrete test cases you will cover (happy path, errors, edge cases, sequences, interactions) and which existing tests already cover parts of it.
4. Stop and wait for explicit approval of the design + test plan.

## After approval
- Write failing tests first (or extend existing ones).
- Implement the minimum code to make the tests pass.
- Update documentation in the same change.

## After the changes
Complete a short summary including:
- What was added/changed and why.
- Any remaining design debt or follow-up items.

# Architecture
   - Every significant module has a simple, narrow interface and a deep implementation. Apply this recursively.
   - Modules are orthogonal: each does one job, has minimal explicit dependencies, and can be understood or replaced independently.
   - Follow DRY: do not duplicate knowledge or behaviour; factor shared logic into single, well-named places.
   - As features grow, split files or group related classes under a parent as needed to keep the architecture clear and navigable.

# Coding Rules
Follow these rules for every change. All new code must be fully testable on the desktop by design.

1. Test-Driven Development
   - Write thorough failing tests first, then the minimum code to make them pass.
   - Cover happy paths, errors, edge cases, sequences, and interactions.
   - Feature order: interface(s) → tests with fakes → real implementation.

2. Naming & code style
   - Python (server/): PEP 8. Modules, functions, and variables are snake_case.
     Classes and exceptions are PascalCase. Non-public names have a leading
     underscore. Every function has a docstring stating purpose, parameters,
     and return value. Docstrings use Google style (Args, Returns, Raises).
     Tests are pytest. PEP 8 wins for spacing: two blank lines between
     top-level functions and classes. One blank line between methods.
   - TypeScript (web/): functions and values are camelCase. Components and
     types are PascalCase. Exported functions have TSDoc stating purpose,
     parameters, and return value. One blank line between functions.
   - Prefer clear descriptive names, keep consistent indentation and formatting.
   - The firmware repository is C++ and is not governed by this file.

3. Documentation
   - Maintain docs/ARCHITECTURE.md explaining overall design detailed but concise.
   - For every major feature/module, keep a short docs/ file covering purpose, public API, key classes, important states/sequences, configuration and testing.
   - Documentation is high-level and practical (what & why). Update it in the same change when behaviour changes.