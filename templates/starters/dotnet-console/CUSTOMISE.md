# Notes for customising (for the assistant)

- Logic in static classes like `Counter`, with checks in `SelfTest`; move to xUnit (`dotnet new xunit`)
  when the owner wants a full test project.
- Keep exit codes: 0 ok, 1 runtime problem.
- This starter was not run on the machine that ships it; run the self-test first.
