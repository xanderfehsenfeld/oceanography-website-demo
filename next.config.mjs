/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/liveocean-web/:file",
        destination: "https://s3.kopah.uw.edu/liveocean-web/:file",
        basePath: false,
      },

      {
        // LiveOcean cas7_t0_x4b hindcast extractions (NetCDF4). The surface
        // explorer reads single days out of these with HTTP range requests;
        // the bucket has no CORS headers, so the browser goes through here.
        source: "/api/cas7/:path*",
        destination: "https://s3.kopah.uw.edu/cas7-t0-x4b/:path*",
        basePath: false,
      },

      {
        source: "/api/forecast/drifters/:file",
        destination:
          "https://oceanography-gis-913205417955.us-west1.run.app/api/forecast/drifters/:file",
        basePath: false,
      },
    ]
  },
}

export default nextConfig
