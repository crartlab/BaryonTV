import AppKit
import MetalKit

/// The document layer. Interactive controls are painted above this view.
final class WorkspaceSurface: MTKView, MTKViewDelegate {
    private struct Tile {
        var rect: SIMD4<Float>
        var flags: SIMD4<Float>
    }
    private struct Camera {
        var viewport = SIMD4<Float>(1, 1, 1, 1)
        var offset = SIMD4<Float>.zero
    }
    private let commands: MTLCommandQueue
    private let grid, edges, tiles: MTLRenderPipelineState
    private let wireSampler: MTLComputePipelineState
    private var wireSampleCount: UInt32 = 65
    private var wireSamples: MTLBuffer?
    private var wireGeometryDirty = true
    private var camera = Camera()
    private var nodeBuffer: MTLBuffer?, linkBuffer: MTLBuffer?
    private(set) var nodeCount = 0, linkCount = 0
    private var tileData = [Tile]()
    private var panAnchor: (pointer: CGPoint, offset: SIMD2<Float>)?
    private var nativeMotion = false
    private var marked = Set<Int>(), hovered = -1
    #if DESKTOP_TEST
    private(set) var directDragSamples = 0
    var onPresentation: ((Double) -> Void)?
    #endif

    required init(coder: NSCoder) { fatalError("Use init(device:)") }
    init(gpu: MTLDevice) throws {
        guard let queue = gpu.makeCommandQueue(),
              let source = Bundle.main.url(forResource: "Canvas", withExtension: "metal")
        else { throw CocoaError(.fileReadUnknown) }
        commands = queue
        let library = try gpu.makeLibrary(source: String(contentsOf: source, encoding: .utf8), options: nil)
        func pipeline(_ vertex: String, _ fragment: String) throws -> MTLRenderPipelineState {
            let spec = MTLRenderPipelineDescriptor()
            spec.vertexFunction = library.makeFunction(name: vertex)
            spec.fragmentFunction = library.makeFunction(name: fragment)
            let attachment = spec.colorAttachments[0]!
            attachment.pixelFormat = .bgra8Unorm
            attachment.isBlendingEnabled = true
            attachment.sourceRGBBlendFactor = .sourceAlpha
            attachment.destinationRGBBlendFactor = .oneMinusSourceAlpha
            return try gpu.makeRenderPipelineState(descriptor: spec)
        }
        grid = try pipeline("background", "grid")
        guard let sampleWires = library.makeFunction(name: "sampleWires") else {
            throw CocoaError(.fileReadCorruptFile)
        }
        wireSampler = try gpu.makeComputePipelineState(function: sampleWires)
        edges = try pipeline("dashedWire", "roundedDashes")
        tiles = try pipeline("card", "overviewTile")
        super.init(frame: .zero, device: gpu)
        isPaused = true
        enableSetNeedsDisplay = true
        delegate = self
        clearColor = MTLClearColorMake(0, 0, 0, 1)
    }

    func apply(_ data: [String: Any]) {
        if let rects = data["rects"] as? [Double], rects.count % 5 == 0,
           let links = data["links"] as? [UInt32], links.count % 2 == 0 {
            nodeCount = rects.count / 5
            let coords = rects.map(Float.init)
            var nodes = [Tile]()
            nodes.reserveCapacity(nodeCount)
            for i in stride(from: 0, to: rects.count, by: 5) {
                let rect = SIMD4<Float>(coords[i], coords[i+1], coords[i+2], coords[i+3])
                let flags = SIMD4<Float>(0, coords[i+4], 0, 0)
                nodes.append(Tile(rect: rect, flags: flags))
            }
            tileData = nodes
            nodeBuffer = nodes.withUnsafeBytes(makeBuffer)
            linkCount = links.count / 2
            linkBuffer = links.withUnsafeBytes(makeBuffer)
            let required = linkCount * Int(wireSampleCount) * MemoryLayout<SIMD4<Float>>.stride
            if required == 0 { wireSamples = nil }
            else if required != wireSamples?.length {
                wireSamples = device?.makeBuffer(length: required, options: .storageModePrivate)
            }
            wireGeometryDirty = true
            marked.removeAll()
            hovered = -1
        }
        if let selection = data["selection"] as? [Int], let hover = data["hover"] as? Int {
            let next = Set(selection)
            if next != marked && (camera.offset.z != 0 || camera.offset.w != 0) { wireGeometryDirty = true }
            var changed = marked.symmetricDifference(next)
            if hover != hovered { changed.formUnion([hovered, hover]) }
            if !changed.isEmpty {
                for i in changed where (0..<nodeCount).contains(i) {
                    tileData[i].flags.x = next.contains(i) ? 1 : 0
                    tileData[i].flags.z = i == hover ? 1 : 0
                }
                nodeBuffer = tileData.withUnsafeBytes(makeBuffer)
            }
            marked = next
            hovered = hover
        }
        if let start = data["pan"] as? [Double], start.count == 4 {
            panAnchor = (CGPoint(x: start[0], y: start[1]), SIMD2(Float(start[2]), Float(start[3])))
            nativeMotion = false
        }
        if data["endPan"] as? Bool == true { endPan() }
        if let v = data["view"] as? [Double], v.count == 9, v.allSatisfy(\.isFinite), v[6] > 0 {
            let region = NSRect(x: v[0], y: v[1], width: v[2], height: v[3])
            if region != frame { frame = region }
            camera.viewport = SIMD4(Float(v[2]), Float(v[3]), Float(v[6]), 1)
            if camera.offset.z != Float(v[7]) || camera.offset.w != Float(v[8]) { wireGeometryDirty = true }
            if !nativeMotion || camera.viewport.z >= 0.10 {
                camera.offset = SIMD4(Float(v[4]), Float(v[5]), Float(v[7]), Float(v[8]))
            }
        }
        needsDisplay = true
    }
    // While the complete board is on the GPU, AppKit supplies pointer samples
    // directly. Shared controls continue to receive the same drag and persist its end.
    func pan(to point: CGPoint) {
        guard camera.viewport.z < 0.10, let anchor = panAnchor else { return }
        nativeMotion = true
        #if DESKTOP_TEST
        directDragSamples += 1
        #endif
        camera.offset.x = anchor.offset.x + Float(point.x - anchor.pointer.x)
        camera.offset.y = anchor.offset.y + Float(point.y - anchor.pointer.y)
        needsDisplay = true
    }
    func endPan() { panAnchor = nil; nativeMotion = false }

    private func makeBuffer(_ bytes: UnsafeRawBufferPointer) -> MTLBuffer? {
        guard let ptr = bytes.baseAddress, !bytes.isEmpty else { return nil }
        return device?.makeBuffer(bytes: ptr, length: bytes.count, options: .storageModeShared)
    }
    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) { needsDisplay = true }
    private func updateWireGeometry(_ command: MTLCommandBuffer) {
        guard wireGeometryDirty, let samples = wireSamples, let nodes = nodeBuffer,
              let links = linkBuffer, let encoder = command.makeComputeCommandEncoder() else { return }
        var delta = SIMD2(camera.offset.z, camera.offset.w)
        encoder.setComputePipelineState(wireSampler)
        encoder.setBuffer(nodes, offset: 0, index: 0)
        encoder.setBuffer(links, offset: 0, index: 1)
        encoder.setBuffer(samples, offset: 0, index: 2)
        encoder.setBytes(&wireSampleCount, length: 4, index: 3)
        encoder.setBytes(&delta, length: 8, index: 4)
        encoder.dispatchThreads(MTLSize(width: linkCount, height: 1, depth: 1),
                                threadsPerThreadgroup: MTLSize(width: wireSampler.threadExecutionWidth, height: 1, depth: 1))
        encoder.endEncoding()
        wireGeometryDirty = false
    }
    func draw(in view: MTKView) {
        guard bounds.width > 1, bounds.height > 1,
              let drawable = currentDrawable, let pass = currentRenderPassDescriptor,
              let command = commands.makeCommandBuffer() else { return }
        updateWireGeometry(command)
        guard let enc = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        enc.setVertexBytes(&camera, length: MemoryLayout<Camera>.stride, index: 0)
        enc.setFragmentBytes(&camera, length: MemoryLayout<Camera>.stride, index: 0)
        enc.setRenderPipelineState(grid)
        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6)
        if let nodes = nodeBuffer {
            enc.setVertexBuffer(nodes, offset: 0, index: 1)
            if let links = linkBuffer, let samples = wireSamples {
                enc.setRenderPipelineState(edges)
                enc.setVertexBuffer(links, offset: 0, index: 2)
                enc.setVertexBuffer(samples, offset: 0, index: 3)
                enc.setVertexBytes(&wireSampleCount, length: 4, index: 4)
                enc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: Int(wireSampleCount)*2, instanceCount: linkCount)
            }
            if camera.viewport.z < 0.10 {
                enc.setRenderPipelineState(tiles)
                var mode = SIMD2<UInt32>.zero
                enc.setVertexBytes(&mode, length: 8, index: 3)
                enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: nodeCount)
            }
        }
        enc.endEncoding()
        #if DESKTOP_TEST
        if let notify = onPresentation {
            drawable.addPresentedHandler { d in let t = d.presentedTime; DispatchQueue.main.async { notify(t) } }
        }
        #endif
        command.present(drawable)
        command.commit()
    }
}
