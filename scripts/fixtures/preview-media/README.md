# 预览测试用视频

这两个文件由 FFmpeg 的 `lavfi testsrc2` 在本地合成，不含外部素材、用户文件或账号信息。两者均无音频，时长 2 秒、320 × 180、15 fps、30 帧。`manifest.json` 记录文件大小、SHA-256 与实际探测出的编码信息。

预览 smoke 使用已验证的视频输入检查解码、播放、拖动及传输。它不再依赖隐藏窗口在固定 1600 ms 内完成 canvas 绘制与 MediaRecorder 编码。正常运行测试无需安装 FFmpeg；只有重新生成或独立验证这些素材时需要它。

## 重新生成

以下命令在仓库根目录执行。本次使用 `ffmpeg 9.0.2-full_build-www.gyan.dev`，两个命令各重复执行一次后输出 SHA-256 一致。其他编码器版本可能产生不同字节；更新素材时需要重新验证并同步 manifest。

```powershell
ffmpeg -hide_banner -nostdin -loglevel error -f lavfi -i testsrc2=size=320x180:rate=15 -t 2 -an -map_metadata -1 -c:v libvpx -pix_fmt yuv420p -b:v 100k -g 15 -deadline best -cpu-used 0 -threads 1 -fflags +bitexact -flags:v +bitexact -y scripts/fixtures/preview-media/video.webm
ffmpeg -hide_banner -nostdin -loglevel error -f lavfi -i testsrc2=size=320x180:rate=15 -t 2 -an -map_metadata -1 -c:v libx264 -profile:v baseline -level 3.0 -pix_fmt yuv420p -g 15 -bf 0 -preset veryslow -crf 30 -movflags +faststart -threads 1 -fflags +bitexact -flags:v +bitexact -y scripts/fixtures/preview-media/h264.mp4
```

## 独立验证

```powershell
ffprobe -v error -count_frames -show_entries stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,nb_read_frames -show_entries format=duration,size -of json scripts/fixtures/preview-media/video.webm
ffprobe -v error -count_frames -show_entries stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,nb_read_frames -show_entries format=duration,size -of json scripts/fixtures/preview-media/h264.mp4
ffmpeg -hide_banner -nostdin -v error -xerror -i scripts/fixtures/preview-media/video.webm -f null -
ffmpeg -hide_banner -nostdin -v error -xerror -i scripts/fixtures/preview-media/h264.mp4 -f null -
```

本次两份视频均探测出 30 帧、`2.000000` 秒，并完整解码成功（退出码 0）；MP4 为 Constrained Baseline、yuv420p，使用 faststart 布局。Electron 中的实际播放与拖动由 `npm run test:preview` 验证。

## 生成竞态的证据边界

保留原始 MediaRecorder 生成逻辑，在开始后受控阻塞 renderer 1800 ms，使绘制错过原有 1600 ms 停止期限：WebM 仅生成 110 字节、MP4 为空；两个文件直接通过 data URL 加载均触发媒体错误 code 4，独立 ffprobe 也无法解析。此实验不经过预览传输服务。普通生成控制组可解码，证实测试输入生成存在时序故障路径。

该实验最初在同源的独立毕设版中完成；普通版采用相同的已校验素材和播放检查。它是受控故障复现，不能证明历史首次失败一定同源，因为当时没有保存出错视频。原始诊断材料保存在毕设版工作目录下的本地 `output/media-decode-20261114/generation/`，不随测试素材分发。

相关 API 行为见 [W3C Canvas 捕获说明](https://w3c.github.io/mediacapture-fromelement/#html-canvas-element-media-capture-extensions)和 [MediaStream Recording](https://www.w3.org/TR/mediastream-recording/)：canvas 帧获取依赖绘制，录制状态与事件异步处理，固定墙钟时长本身不验证实际媒体帧。
