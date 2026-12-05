# 路过世界 · 边境胃 · v2.0.0

路过世界是可离线运行的本机旅行影像档案。第二版增加自动漫游、横向国家长廊、旅行画册、影像马赛克、独立人像胶卷，以及国家照片编排。手记和马赛克在国家长廊左下角打开。

公开源代码从相应本机版本整理，使用通用占位标志和空档案。第一次启动后，可在后台导入自己的照片。数据、照片展示副本与源代码分开保存。

## 在本机运行

需要 Python 3.12，以及依赖清单指定的 Pillow。首次安装依赖需要联网，日常浏览可以离线使用。

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r 01-Website/requirements.txt
.venv/bin/python 01-Website/server.py serve
```

打开 [旅行展厅](http://127.0.0.1:8765/) 或 [管理后台](http://127.0.0.1:8765/admin)。开发服务只在本机运行。服务会在项目的 `05-Archive-Data/archive` 中创建档案。需要迁移时，可在管理后台下载完整备份。

结束运行可在启动终端按 **Control+C**。也可在项目目录运行以下命令。

```sh
.venv/bin/python 01-Website/server.py stop
```

## 维护

从项目的 `01-Website` 目录运行 `../.venv/bin/python -m unittest discover -s tests`。第三方资料见[来源与许可](THIRD_PARTY_NOTICES.md)。

## 许可证

本项目代码及随附说明以 [MIT](LICENSE) 许可发布。
