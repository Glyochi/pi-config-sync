# Provenance notices

## rpiv preference questionnaire

The preference adapter, reducer/state machine, terminal components, configuration,
localization, RPC fallback, external-editor helper, and inline-math scanner derive from
`@juicesharp/rpiv-ask-user-question@2.12.0` and the config-local fork based on it.
The upstream MIT license and copyright notice are retained verbatim in `LICENSE`.
The local fork's display-only inline-math changes are included in that derived code.

## learn graded quiz

The graded quiz adapter and bounded quiz viewport derive from
`amosblomqvist/learn`, reviewed upstream at commit
`7cfd8942f82ab9476e63572387e1fe9bcea5082c`, and from the local learning-toolkit
adaptations of that code. Upstream did not include a license file at the reviewed
revision. No new license or redistribution permission is asserted for those portions.
Review upstream terms before redistributing this combined package.

## Combined package

This is a private config-local consolidation. `UNLICENSED` in `package.json` applies to
the combined package metadata and does not remove or replace the rpiv MIT notice.
No claim is made that every portion of the combined package is MIT-licensed.
