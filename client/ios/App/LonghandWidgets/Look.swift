import SwiftUI
import WidgetKit

extension Color {
    init(hex: UInt32, _ opacity: Double = 1) {
        self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255,
                  blue: Double(hex & 255) / 255, opacity: opacity)
    }
}

/// The design's tokens, for the app's theme and for tinted rendering.
struct Ink {
    var light = false
    var tinted = false

    private var dark: Bool { tinted || !light }
    var t1: Color { dark ? .white : Color(hex: 0x17120F) }
    var t2: Color { dark ? .white.opacity(0.8) : Color(hex: 0x17120F, 0.76) }
    var fill: Color { dark ? .white.opacity(0.16) : Color(hex: 0x17120F, 0.08) }
    var fill2: Color { dark ? .white.opacity(0.26) : Color(hex: 0x17120F, 0.14) }
    var ring0: Color { dark ? .white.opacity(0.27) : Color(hex: 0x17120F, 0.16) }
    var acc: Color { dark ? Color(hex: 0xF5A54A) : Color(hex: 0xE8590C) }
    var needle: Color { Color(hex: 0xF0620A) }
    /// The solid button: white with dark text, or in a tinted widget a stronger fill.
    var btn: Color { tinted ? .white.opacity(0.36) : (light ? Color(hex: 0x17120F) : .white) }
    var btt: Color { tinted || light ? .white : Color(hex: 0x111111) }
}

extension Font {
    static func lh(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) }
}

struct Glow: View {
    var color: Color
    var at: UnitPoint
    var rx: CGFloat
    var ry: CGFloat
    var body: some View {
        GeometryReader { g in
            EllipticalGradient(colors: [color, color.opacity(0)], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
                .frame(width: g.size.width * rx * 2, height: g.size.height * ry * 2)
                .position(x: g.size.width * at.x, y: g.size.height * at.y)
        }
    }
}

/// The night-blue sky behind every Home Screen card.
struct Sky: View {
    var light: Bool
    var body: some View {
        ZStack {
            if light {
                LinearGradient(stops: [.init(color: Color(hex: 0xF6F3FA), location: 0), .init(color: Color(hex: 0xDDE8FF), location: 0.34),
                                       .init(color: Color(hex: 0xB5D4FF), location: 0.7), .init(color: Color(hex: 0x93C6FF), location: 1)],
                               startPoint: .top, endPoint: .bottom)
                Glow(color: Color(hex: 0x78C8FF, 0.6), at: UnitPoint(x: 0.96, y: 0.74), rx: 0.7, ry: 0.5)
            } else {
                LinearGradient(stops: [.init(color: Color(hex: 0x040A2C), location: 0), .init(color: Color(hex: 0x08195A), location: 0.4),
                                       .init(color: Color(hex: 0x0B2E86), location: 0.72), .init(color: Color(hex: 0x1E4FA0), location: 1)],
                               startPoint: UnitPoint(x: 0.4, y: 0), endPoint: UnitPoint(x: 0.6, y: 1))
                Glow(color: Color(hex: 0x40BEFF, 0.2), at: UnitPoint(x: 0.96, y: 0.82), rx: 0.75, ry: 0.55)
                Glow(color: Color(hex: 0x1846E6, 0.4), at: UnitPoint(x: 0.0, y: 0.66), rx: 0.8, ry: 0.5)
            }
        }
    }
}

struct Ember: View {
    var light: Bool
    var body: some View {
        ZStack {
            if light {
                LinearGradient(colors: [Color(hex: 0xFFF6F0), Color(hex: 0xFFE2CC), Color(hex: 0xFFC292)], startPoint: .top, endPoint: .bottom)
            } else {
                LinearGradient(colors: [Color(hex: 0x3A0A06), Color(hex: 0xA5220A), Color(hex: 0xB5400F)],
                               startPoint: UnitPoint(x: 0.1, y: 0), endPoint: UnitPoint(x: 0.9, y: 1))
                Glow(color: Color(hex: 0xC4140A, 0.45), at: UnitPoint(x: 0, y: 0.55), rx: 0.7, ry: 0.6)
                Glow(color: Color(hex: 0x5A061E, 0.6), at: UnitPoint(x: 0.92, y: 0.02), rx: 0.55, ry: 0.5)
            }
        }
    }
}

/// The thin light rim of the glass cards.
struct Rim: View {
    var light: Bool
    var body: some View {
        let hi = Color.white.opacity(light ? 0.95 : 0.5), lo = Color.white.opacity(light ? 0.45 : 0.1)
        ContainerRelativeShape()
            .strokeBorder(LinearGradient(stops: [.init(color: hi, location: 0), .init(color: lo, location: 0.26),
                                                 .init(color: lo.opacity(0.3), location: 0.5), .init(color: lo, location: 0.74),
                                                 .init(color: hi, location: 1)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.2)
    }
}

/// Pause, play and the app's mark, drawn as the design draws them.
struct PauseGlyph: Shape {
    func path(in r: CGRect) -> Path {
        let u = r.width / 24
        var p = Path()
        for x in [5.5, 13.7] {
            p.addRoundedRect(in: CGRect(x: x * u, y: 4 * u, width: 4.8 * u, height: 16 * u), cornerSize: CGSize(width: 1.6 * u, height: 1.6 * u))
        }
        return p
    }
}

struct PlayGlyph: Shape {
    func path(in r: CGRect) -> Path {
        let u = r.width / 24
        func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * u, y: y * u) }
        var p = Path()
        p.move(to: pt(7, 4.8))
        p.addLine(to: pt(7, 19.2))
        p.addCurve(to: pt(8.9, 20.2), control1: pt(7, 20.2), control2: pt(8.1, 20.8))
        p.addLine(to: pt(19.6, 13))
        p.addCurve(to: pt(19.6, 11), control1: pt(20.3, 12.5), control2: pt(20.3, 11.5))
        p.addLine(to: pt(8.9, 3.8))
        p.addCurve(to: pt(7, 4.8), control1: pt(8.1, 3.2), control2: pt(7, 3.8))
        p.closeSubpath()
        return p
    }
}

struct Mark: View {
    var size: CGFloat
    var tile = true
    var body: some View {
        let u = size / 84
        ZStack {
            if tile { RoundedRectangle(cornerRadius: 20 * u, style: .continuous).fill(Color(hex: 0x0B0B0E)) }
            Circle().stroke(Color(hex: 0xFBF9F7), lineWidth: 13 * u).frame(width: 42 * u, height: 42 * u)
            Path { p in
                for (a, b, c, d) in [(42, 14, 42, 27), (42, 57, 42, 70), (14, 42, 27, 42), (57, 42, 70, 42)] as [(CGFloat, CGFloat, CGFloat, CGFloat)] {
                    p.move(to: CGPoint(x: a * u, y: b * u)); p.addLine(to: CGPoint(x: c * u, y: d * u))
                }
            }.stroke(Color(hex: 0x141110, 0.85), lineWidth: 2.4 * u)
            Path { p in p.move(to: CGPoint(x: 51 * u, y: 26.5 * u)); p.addLine(to: CGPoint(x: 60 * u, y: 11 * u)) }
                .stroke(Color(hex: 0xF0620A), style: StrokeStyle(lineWidth: 6 * u, lineCap: .round))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
