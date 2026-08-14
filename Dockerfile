# Build stage
FROM node:21 AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
# Content lives in Sanity, not in the source tree, so an unchanged source tree
# must still produce a fresh build. Vary this arg to invalidate the build layer.
ARG CACHEBUST=0
RUN echo "cachebust=$CACHEBUST" && npm run build

FROM nginx:alpine

RUN rm /etc/nginx/conf.d/default.conf
COPY --from=build /app/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]