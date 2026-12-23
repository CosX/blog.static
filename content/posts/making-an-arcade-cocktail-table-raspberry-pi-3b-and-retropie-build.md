---
title: Making an arcade cocktail table - Raspberry pi 3B+ and Retropie build
publishedAt: 2020-05-05T22:00:00.000Z
updatedAt: 2024-06-05T19:35:40Z
tags:
  - raspberry pi
metaDescription: Build a retro arcade cocktail table using Raspberry Pi and RetroPie. Follow this guide for detailed woodworking instructions, hardware setup, and software configuration to bring classic arcade games into your home.
---

While on a company outing with my company to a nearby arcade pub, I came across a table with a built-in arcade system. I thought to myself that this would make a great piece of furniture in my house. I already own a Raspberry pi 3 and I have a spare monitor that I don't use. So I went straight to eBay and started ordering some stuff. 

## Building a table 

First of all, we need to do some woodworking. We're building a table after all. We're going to need some parts to make an arcade table. 

* Raspberry pi 3 B+
* SD-card with RetroPie distro installed
* Some MDF-boards
* [Cabinet Kits Joystick + Chrome LED Buttons](https://www.ebay.com/itm/2-Player-Arcade-Contest-DIY-Retropie-Cabinet-Kits-Joystick-Chrome-LED-Buttons/132730478883)
* An old 24" monitor
* Custom cut glass
* Micro USB power adapter
* Power strip 

We need to figure out the measurements for our boards. I did this by feel, but feel free to use my measurements if you want to recreate this. 

* Long sides: 58x73cm
* Short sides: 58x50cm
* Top: 60x105cm
* Controller boxes: 18x9x9cm
* Cutout in the top for monitor: 53x30cm
* Cutout in the top for controller box: 10x30cm
* Four legs for support: 60cm

![](/images/posts/making-an-arcade-cocktail-table-raspberry-pi-3b-and-retropie-build/tinkercad.webp)

## Assembly 

* Assembly is basically to screw everything together with wooden screws. Attach legs to the long sides and drill the sides to the short sides.
* Make sure to paint the boards in the color you want.
* The holes in the top need to be cut out. After cutting out the top, we need to have a mount to hold the screen. I took some leftover wood scraps and made a simple mount to hold the screen in place. I also peeled the excess plastic off the screen to make it smaller.

![](/images/posts/making-an-arcade-cocktail-table-raspberry-pi-3b-and-retropie-build/20200428-092726.jpg)

* The controller boxes need holes for joysticks and buttons. Make sure to use a drill bit that creates a 1-inch hole.
* Holes for controller boxes need to be cut out and can be placed at the desired height. Feed cables through this hole and to the Raspberry Pi. I also drilled a hole for the start button on the side panel.
* This is what the insides look like. Controllers, speakers, and screen all connected to the Raspberry Pi. All power is provided by the power strip. The Pi and power strip is fastened with velcro.

![](/images/posts/making-an-arcade-cocktail-table-raspberry-pi-3b-and-retropie-build/20200504-105143.jpg)

* To add some flavor, we wrap some stickers on the top and controller sides.
* To fasten the top, I drilled in some hinges on one side and hooks in the other. The finished machine looks like this.

![](/images/posts/making-an-arcade-cocktail-table-raspberry-pi-3b-and-retropie-build/euydhimxkamjbkc.jpeg)

Now we're ready to configure the machine. This is the easiest part of the entire build. I recommend following their [documentation](https://github.com/RetroPie/RetroPie-Setup/wiki/First-Installation).

* Mount the RetroPie image onto your Raspberry pi following [this guide](https://retropie.org.uk/docs/First-Installation/) using [Etcher](https://www.balena.io/etcher/).
* Once booted up, you need to configure the controllers. This should pop up during the first boot up.
* You can load ROMs with USB stick by following [this guide](https://github.com/RetroPie/RetroPie-Setup/wiki/Transferring-Roms). 

## Split-screen support
The initial orientation of the screen will be in landscape mode. This is an awkward orientation to play in. We can apply a GLSL shader to avoid this issue. Luckily [someone](https://www.reddit.com/r/RetroPie/comments/97x016/tutorial_split_screen_cocktail_mode_on_retropie/) on Reddit solved this issue. This is what that looks like:

<figure class="kg-card kg-embed-card"><div class="twitter-tweet twitter-tweet-rendered" style="display: flex; max-width: 550px; width: 100%; margin-top: 10px; margin-bottom: 10px;"><iframe id="twitter-widget-0" scrolling="no" frameborder="0" allowtransparency="true" allowfullscreen="true" class="" style="position: static; visibility: visible; width: 550px; height: 738px; display: block; flex-grow: 1;" title="Twitter Tweet" src="https://platform.twitter.com/embed/index.html?creatorScreenName=karlsolgard&amp;dnt=false&amp;embedId=twitter-widget-0&amp;frame=false&amp;hideCard=false&amp;hideThread=false&amp;id=1245073060610310144&amp;lang=en&amp;origin=https%3A%2F%2Fblog.novacare.no%2Fmaking-an-arcade-cocktail-table-raspberry-pi-3-build%2F&amp;siteScreenName=novacare_as&amp;theme=light&amp;widgetsVersion=ed20a2b%3A1601588405575&amp;width=550px" data-tweet-id="1245073060610310144"></iframe></div></figure>
