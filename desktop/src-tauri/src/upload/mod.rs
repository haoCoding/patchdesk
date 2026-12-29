//! 正式上传：把补丁 zip 传到正式环境的 FTP / FTPS / SFTP 服务器，按「根目录/年/月日」归档。
//!
//! - `store`：服务器配置（密码在系统密钥库，共用 `release::secret`）
//! - `remote`：三种协议的连接、指纹校验与文件操作，统一成同步接口，在阻塞线程里跑
//! - `task`：上传任务，状态由后端持有，窗口重建后可恢复

pub mod remote;
pub mod store;
pub mod task;
