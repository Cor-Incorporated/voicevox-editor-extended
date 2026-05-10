# Fork Notice

This repository is a fork of VOICEVOX Editor.

## Original Repository

- URL: <https://github.com/VOICEVOX/voicevox.git>
- License: 元リポジトリ由来の `LICENSE` および `LGPL_LICENSE` を参照

## Fork Information

- Fork Date: 2026-01-18
- Forked by: Cor.株式会社（代表取締役 寺田康佑）
- Purpose: 本リポジトリは VOICEVOX Editor に拡張イントネーション辞書連携を
  検証・実装するためのフォークです。Cor.株式会社の独自プロダクト本体ではなく、
  VOICEVOX Editor のOSSフォークとして管理します。

`Fork Date` は、ローカル Git 履歴上で `origin/main` から分岐した後の
最初のフォーク固有コミット（`5ab45c8e`, 2026-01-18 10:59:38 +0900）を根拠にしています。
元リポジトリ自体の初期コミット日は 2021-08-01 です。

## Modifications

ローカル Git の `origin/main..HEAD` で確認できる主な改変箇所は以下です。

- `src/components/Dialog/`: 拡張イントネーション辞書用の管理・編集 UI を追加
- `src/infrastructures/extendedDictApi.ts`: 拡張辞書 API クライアントを追加
- `src/store/audio.ts`, `src/store/type.ts`, `src/store/ui.ts`: 拡張辞書の適用と UI 状態を追加
- `src/components/Menu/MenuBar/`: 拡張版向けのメニュー・タイトルバー調整
- `EXTENDED_DICTIONARY.md`, `README.md`: 拡張辞書機能に関する説明を追加
- `.github/workflows/`, `Dockerfile.browser`, `build/linux/installer_linux.template.sh`: 拡張版ビルド・CI・配布向け調整
- `tests/e2e/browser/`, `tests/unit/components/Dialog/`: 拡張辞書機能向けテストを追加・調整
- `.claude/`: ローカル開発支援用メタデータが Git 履歴上に含まれています

2026年5月10日時点のローカル確認では、顧客固有情報に該当する文字列は
検出されていません。また、フォーク固有コミットは2026年1月18日の15件であり、
2026年4月以降のフォーク固有コミットは確認されていません。

## License Compliance

本フォークは元リポジトリのライセンス条項を遵守します。
既存の `LICENSE` および `LGPL_LICENSE` は削除・改変せず保持します。
改変箇所があれば明示し、ソースコードを公開可能な状態に保ちます。

## 取り扱い方針

本リポジトリは、Cor.株式会社の独自プロダクト本体ではなく、VOICEVOX Editorの
OSSフォークとして取り扱います。
ローカル remote には `upstream` として
`https://github.com/Cor-Incorporated/voicevox-editor-extended.git` が
設定されています。
VOICEVOX のライセンス制約上、フォーク元のライセンス条項を厳密に遵守する必要があり、
Cor.株式会社の汎用Core実装とは分離して管理します。

このフォークに顧客固有のプロンプト、ログ、契約情報、運用メモ、環境変数、
認証情報、提供素材を含めてはなりません。
