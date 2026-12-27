//! 提交前的全部校验：按「部署到」分组、读补丁包、每个环境的大小上限。
//! 任何一项不过就一个环境都不发——不能发了一半才发现第二个环境的包超限。

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::client::{ZipRow, MAX_SUBMIT_BYTES};
use super::error::AppError;
use super::store::EnvConfig;

/// 补丁表格的一行。`env_id` 是「部署到」选的环境，`None` = 所有环境。
/// 也原样存进提交任务：窗口被销毁重建后前端靠它恢复表格。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowInput {
    pub path: String,
    pub env_id: Option<String>,
    pub questionid: String,
    pub tester: String,
    pub note: String,
}

pub fn file_name(path: &str) -> String {
    Path::new(path.trim())
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 按每行的「部署到」分组：返回 `(环境下标, 行下标)`，按设置里的环境顺序，没有行的环境跳过。
/// 选的环境已被删掉就报错，不能悄悄当成「所有环境」。
pub fn plan(envs: &[EnvConfig], rows: &[RowInput]) -> Result<Vec<(usize, Vec<usize>)>, AppError> {
    if rows.is_empty() {
        return Err(AppError::input("release.noRows", "至少要有一个补丁包"));
    }
    if envs.is_empty() {
        return Err(AppError::input("release.noEnv", "请先到设置里添加发版环境"));
    }
    let gone = rows.iter().find(|r| {
        r.env_id
            .as_ref()
            .is_some_and(|id| envs.iter().all(|e| &e.id != id))
    });
    if let Some(r) = gone {
        return Err(AppError::input(
            "release.envGone",
            format!(
                "补丁「{}」选的环境已经不存在，请重新选择「部署到」",
                file_name(&r.path)
            ),
        ));
    }
    let groups: Vec<(usize, Vec<usize>)> = envs
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let picked = rows
                .iter()
                .enumerate()
                .filter(|(_, r)| r.env_id.as_ref().is_none_or(|id| id == &e.id))
                .map(|(j, _)| j)
                .collect();
            (i, picked)
        })
        .filter(|(_, picked): &(usize, Vec<usize>)| !picked.is_empty())
        .collect();
    for (n, (a, _)) in groups.iter().enumerate() {
        let same = groups[n + 1..]
            .iter()
            .find(|(b, _)| envs[*b].url.eq_ignore_ascii_case(&envs[*a].url));
        if let Some((b, _)) = same {
            return Err(AppError::input(
                "release.envDuplicate",
                format!(
                    "环境「{}」和「{}」是同一个地址，同一个包会建两张发版单；请改「部署到」或删掉重复的环境",
                    envs[*a].name, envs[*b].name
                ),
            ));
        }
    }
    Ok(groups)
}

/// 读补丁包并校验行。在阻塞线程里跑：包可能有几十 MB。
pub fn read_rows(rows: &[RowInput]) -> Result<Vec<ZipRow>, AppError> {
    rows.iter()
        .map(|r| {
            let filename = file_name(&r.path);
            if !filename.to_ascii_lowercase().ends_with(".zip") {
                return Err(AppError::input(
                    "release.notZip",
                    format!("只能提交 zip 补丁包：{}", r.path),
                ));
            }
            let path = Path::new(r.path.trim());
            let data = std::fs::read(path)
                .map_err(|e| AppError::io(&format!("读取补丁包 {}", path.display()), e))?;
            Ok(ZipRow {
                filename,
                questionid: r.questionid.trim().to_string(),
                tester: r.tester.trim().to_string(),
                note: r.note.trim().to_string(),
                data,
            })
        })
        .collect()
}

/// 发往一个环境的包合计不能超过 [`MAX_SUBMIT_BYTES`]。
pub fn check_size(name: &str, rows: &[&ZipRow]) -> Result<(), AppError> {
    const MB: f64 = 1024.0 * 1024.0;
    let total: u64 = rows.iter().map(|r| r.data.len() as u64).sum();
    if total > MAX_SUBMIT_BYTES {
        return Err(AppError::input(
            "release.tooLarge",
            format!(
                "发往「{name}」的补丁包合计 {:.1} MB，超过 {} MB，请分几次提交",
                total as f64 / MB,
                MAX_SUBMIT_BYTES as f64 / MB
            ),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(path: &str, env_id: Option<&str>) -> RowInput {
        RowInput {
            path: path.into(),
            env_id: env_id.map(str::to_string),
            questionid: String::new(),
            tester: String::new(),
            note: String::new(),
        }
    }

    fn env_at(id: &str, url: &str) -> EnvConfig {
        EnvConfig {
            id: id.into(),
            name: id.into(),
            url: url.into(),
            ..EnvConfig::default()
        }
    }

    #[test]
    fn 按部署到分组_所有环境的行发往每个环境_没有行的环境跳过() {
        let envs = [
            env_at("a", "http://a"),
            env_at("b", "http://b"),
            env_at("c", "http://c"),
        ];
        let rows = [row("D:/p1.zip", None), row("D:/p2.zip", Some("b"))];
        assert_eq!(
            plan(&envs, &rows).unwrap(),
            vec![(0, vec![0]), (1, vec![0, 1]), (2, vec![0])]
        );
        let rows = [row("D:/p1.zip", Some("c")), row("D:/p2.zip", Some("a"))];
        assert_eq!(
            plan(&envs, &rows).unwrap(),
            vec![(0, vec![1]), (2, vec![0])],
            "按设置里的环境顺序发"
        );
    }

    #[test]
    fn 分组校验_无行_无环境_选的环境已删_地址重复都一个不发() {
        let envs = [env_at("a", "http://a"), env_at("b", "http://B")];
        assert_eq!(plan(&envs, &[]).unwrap_err().code, "release.noRows");
        assert_eq!(
            plan(&[], &[row("D:/p.zip", None)]).unwrap_err().code,
            "release.noEnv"
        );
        let gone = plan(&envs, &[row("D:/p.zip", Some("gone"))]).unwrap_err();
        assert_eq!(gone.code, "release.envGone");
        assert!(gone.detail.contains("p.zip"));
        let same = [env_at("a", "http://h"), env_at("b", "http://H")];
        assert_eq!(
            plan(&same, &[row("D:/p.zip", None)]).unwrap_err().code,
            "release.envDuplicate"
        );
        assert!(
            plan(&same, &[row("D:/p.zip", Some("a"))]).is_ok(),
            "只发其中一个就不会重复建单"
        );
    }

    #[test]
    fn 每个环境各自限制合计大小() {
        let zip = |len: u64| ZipRow {
            filename: "p.zip".into(),
            questionid: String::new(),
            tester: String::new(),
            note: String::new(),
            data: vec![0; len as usize],
        };
        let (half, rest) = (zip(MAX_SUBMIT_BYTES / 2), zip(MAX_SUBMIT_BYTES / 2 + 1));
        assert!(check_size("A", &[&half]).is_ok());
        assert!(check_size("A", &[&half, &zip(MAX_SUBMIT_BYTES / 2)]).is_ok());
        let e = check_size("A", &[&half, &rest]).unwrap_err();
        assert_eq!(e.code, "release.tooLarge");
        assert!(e.detail.contains("「A」"));
    }

    #[test]
    fn 行校验_只收_zip() {
        assert_eq!(
            read_rows(&[row("D:/a.rar", None)]).err().unwrap().code,
            "release.notZip"
        );
        let dir = std::env::temp_dir().join(format!("patchdesk-rows-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("7691_改造.zip");
        std::fs::write(&zip, b"PK").unwrap();
        let rows = read_rows(&[RowInput {
            tester: " 李四 ".into(),
            ..row(zip.to_str().unwrap(), Some("a"))
        }])
        .unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(
            (
                rows[0].filename.as_str(),
                rows[0].tester.as_str(),
                rows[0].data.as_slice()
            ),
            ("7691_改造.zip", "李四", &b"PK"[..])
        );
    }
}
