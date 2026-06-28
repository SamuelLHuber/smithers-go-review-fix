# smithers-go-review-fix

> Harsh Go code review **with surgical fix loop** for [smithers](https://smithers.sh).

Reviews your Go code against [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments), then fixes issues **one at a time** — validating with `go test` and `go vet` after each change.

## Installation

```bash
smithers workflow install github.com/SamuelLHuber/smithers-go-review-fix
```

Or clone into `.smithers/workflows/`.

## Usage

```bash
smithers workflow run go-review-fix \
  --prompt "Review the Go code in this repo" \
  --root . \
  --allow-network
```

## How it Works

```
1. REVIEW  → Agent reads wiki + code, produces structured issues
              (severity, category, file, line, description, remediation)
2. LOOP     → For each critical/major issue:
   a. FIX   → Agent fixes ONLY that issue
   b. TEST  → execSync runs go test + go vet
   c. NEXT  → Loop to next issue
3. OUTPUT  → Summary with grade, issues fixed/remaining, test status
```

## Agent Requirements

This workflow uses the **PiAgent** with `provider: "optiverse"`, `model: "Kimi-K2.6"`.
Ensure your `pi` CLI has the optiverse provider configured.

## Output

```json
{
  "overallGrade": "C+",
  "summary": "...",
  "totalIssues": 13,
  "fixedIssues": 7,
  "remainingIssues": 6,
  "filesChanged": ["main.go", "..."],
  "allTestsPassing": true
}
```

## Related

- [`smithers-go-review`](https://github.com/SamuelLHuber/smithers-go-review) — Review only, no fix loop.

## License

MIT
